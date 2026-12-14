create extension if not exists "pgcrypto";

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  sku text not null,
  name text not null,
  unit_price numeric(12,2) not null check (unit_price >= 0),
  low_stock_threshold integer not null default 5 check (low_stock_threshold >= 0),
  created_at timestamptz not null default now(),
  unique (owner_id, sku)
);

create table if not exists clients (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  name text not null,
  phone text,
  balance_due numeric(12,2) not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists stock_movements (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  product_id uuid not null references products (id) on delete cascade,
  delta integer not null,
  reason text not null check (reason in ('opening', 'restock', 'sale', 'return', 'damage', 'adjustment')),
  reference_id uuid,
  created_at timestamptz not null default now()
);

create table if not exists sales (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  client_id uuid references clients (id),
  total_amount numeric(12,2) not null check (total_amount >= 0),
  amount_paid numeric(12,2) not null check (amount_paid >= 0),
  payment_status text not null check (payment_status in ('paid', 'partial', 'credit')),
  created_at timestamptz not null default now()
);

create table if not exists sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales (id) on delete cascade,
  product_id uuid not null references products (id),
  qty integer not null check (qty > 0),
  sold_price numeric(12,2) not null check (sold_price >= 0)
);

alter table products enable row level security;
alter table clients enable row level security;
alter table stock_movements enable row level security;
alter table sales enable row level security;
alter table sale_items enable row level security;

create policy "owner_products" on products
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy "owner_clients" on clients
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy "owner_movements" on stock_movements
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy "owner_sales" on sales
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy "owner_sale_items" on sale_items
  for all using (
    exists (select 1 from sales s where s.id = sale_items.sale_id and s.owner_id = auth.uid())
  );

create or replace function confirm_sale(
  p_owner_id uuid,
  p_client_id uuid,
  p_payment_status text,
  p_amount_paid numeric,
  p_items jsonb
) returns uuid
language plpgsql
security definer
as $$
declare
  v_sale_id uuid;
  v_total numeric(12,2) := 0;
  v_paid numeric(12,2) := 0;
  v_line jsonb;
  v_prod record;
  v_qty integer;
begin
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Sale must include at least one item';
  end if;

  for v_line in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_line->>'qty')::integer;
    if v_qty is null or v_qty <= 0 then
      raise exception 'Invalid item quantity';
    end if;

    select id, unit_price into v_prod
    from products
    where id = (v_line->>'product_id')::uuid and owner_id = p_owner_id;

    if not found then
      raise exception 'Product not found';
    end if;

    v_total := v_total + (v_prod.unit_price * v_qty);
  end loop;

  if p_payment_status = 'paid' then
    v_paid := v_total;
  elsif p_payment_status = 'credit' then
    v_paid := 0;
  elsif p_payment_status = 'partial' then
    v_paid := greatest(0, least(v_total, coalesce(p_amount_paid, 0)));
  else
    raise exception 'Invalid payment status';
  end if;

  insert into sales (owner_id, client_id, total_amount, amount_paid, payment_status)
  values (p_owner_id, p_client_id, v_total, v_paid, p_payment_status)
  returning id into v_sale_id;

  for v_line in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_line->>'qty')::integer;

    select id, unit_price into v_prod
    from products
    where id = (v_line->>'product_id')::uuid and owner_id = p_owner_id;

    insert into sale_items (sale_id, product_id, qty, sold_price)
    values (v_sale_id, v_prod.id, v_qty, v_prod.unit_price);

    insert into stock_movements (owner_id, product_id, delta, reason, reference_id)
    values (p_owner_id, v_prod.id, -v_qty, 'sale', v_sale_id);
  end loop;

  if p_client_id is not null and (v_total - v_paid) > 0 then
    update clients
    set balance_due = balance_due + (v_total - v_paid)
    where id = p_client_id and owner_id = p_owner_id;
  end if;

  return v_sale_id;
end;
$$;