-- 024: Planilha de custos — perfis de material (preço/kg, consumo, valor e vida útil da
-- máquina) e parâmetros gerais (reserva para falhas, lucro desejado, faixas de taxa).
-- Idempotente. Os perfis iniciais (PLA, PETG, ABS, TPU, Resina) são criados pelo sistema
-- na primeira abertura da planilha.

create table if not exists public.cost_profiles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  kind text not null default 'filament' check (kind in ('filament','resin')),
  price_per_kg numeric(12,2) not null default 0 check (price_per_kg >= 0),
  power_kw numeric(8,3) not null default 0 check (power_kw >= 0),
  machine_value numeric(12,2) not null default 0 check (machine_value >= 0),
  life_hours numeric(12,2) not null default 5000 check (life_hours > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists cost_profiles_org_name_idx on public.cost_profiles(organization_id, lower(name));
alter table public.cost_profiles enable row level security;
drop policy if exists cost_profiles_access on public.cost_profiles;
create policy cost_profiles_access on public.cost_profiles for all
  using(organization_id in (select public.get_my_organization_ids()))
  with check(organization_id in (select public.get_my_organization_ids()));

create table if not exists public.cost_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  failure_percent numeric(6,2) not null default 20 check (failure_percent >= 0 and failure_percent < 100),
  target_profit_percent numeric(6,2) not null default 30 check (target_profit_percent >= 0 and target_profit_percent < 100),
  extra_fee numeric(12,2) not null default 0.49 check (extra_fee >= 0),
  -- [{"min":0,"fee_percent":0.21,"fixed_fee":4.5}, ...]: a faixa vale de "min" até o "min" da próxima
  fee_bands jsonb not null default '[{"min":0,"fee_percent":0.21,"fixed_fee":4.5},{"min":80,"fee_percent":0.15,"fixed_fee":16},{"min":100,"fee_percent":0.15,"fixed_fee":20},{"min":200,"fee_percent":0.15,"fixed_fee":26}]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.cost_settings enable row level security;
drop policy if exists cost_settings_access on public.cost_settings;
create policy cost_settings_access on public.cost_settings for all
  using(organization_id in (select public.get_my_organization_ids()))
  with check(organization_id in (select public.get_my_organization_ids()));
