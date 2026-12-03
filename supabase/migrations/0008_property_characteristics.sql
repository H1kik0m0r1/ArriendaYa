-- Fase 7 / Ampliacion de caracteristicas de inmuebles en public.properties
-- Migracion estrictamente aditiva e idempotente (no modifica 0001..0007 ni altera publicaciones historicas).
-- Reutiliza columnas existentes de 0001: includes_administration, administration_fee, parking, stratum, nearby_centers, condition.

alter table public.properties
  add column if not exists has_parking boolean,
  add column if not exists parking_type text,
  add column if not exists nearby_places jsonb,
  add column if not exists property_age_category text,
  add column if not exists construction_year int,
  add column if not exists approximate_age_years int;

do $$
begin
  -- Estrato socioeconomico valido (1 a 6) o NULL cuando no se conoce; NOT VALID para no romper datos historicos.
  if not exists (
    select 1
    from pg_constraint
    where conname = 'properties_stratum_range_check'
      and conrelid = 'public.properties'::regclass
  ) then
    alter table public.properties
      add constraint properties_stratum_range_check
      check (stratum is null or (stratum between 1 and 6)) not valid;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'properties_administration_fee_check'
      and conrelid = 'public.properties'::regclass
  ) then
    alter table public.properties
      add constraint properties_administration_fee_check
      check (
        administration_fee is null
        or (administration_fee >= 0 and includes_administration = false)
      ) not valid;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'properties_parking_count_check'
      and conrelid = 'public.properties'::regclass
  ) then
    alter table public.properties
      add constraint properties_parking_count_check
      check (parking is null or parking >= 0) not valid;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'properties_parking_type_check'
      and conrelid = 'public.properties'::regclass
  ) then
    alter table public.properties
      add constraint properties_parking_type_check
      check (
        parking_type is null
        or parking_type in ('privado', 'cubierto', 'descubierto', 'compartido')
      ) not valid;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'properties_parking_consistency_check'
      and conrelid = 'public.properties'::regclass
  ) then
    alter table public.properties
      add constraint properties_parking_consistency_check
      check (
        has_parking is null
        or (has_parking = false and coalesce(parking, 0) = 0 and parking_type is null)
        or (has_parking = true and parking is not null and parking >= 1)
      ) not valid;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'properties_nearby_places_array_check'
      and conrelid = 'public.properties'::regclass
  ) then
    alter table public.properties
      add constraint properties_nearby_places_array_check
      check (nearby_places is null or jsonb_typeof(nearby_places) = 'array') not valid;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'properties_age_category_check'
      and conrelid = 'public.properties'::regclass
  ) then
    alter table public.properties
      add constraint properties_age_category_check
      check (
        property_age_category is null
        or property_age_category in ('nuevo', 'usado_reciente', 'antiguo')
      ) not valid;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'properties_construction_year_check'
      and conrelid = 'public.properties'::regclass
  ) then
    alter table public.properties
      add constraint properties_construction_year_check
      check (
        construction_year is null
        or (construction_year between 1850 and 2100)
      ) not valid;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'properties_approximate_age_years_check'
      and conrelid = 'public.properties'::regclass
  ) then
    alter table public.properties
      add constraint properties_approximate_age_years_check
      check (
        approximate_age_years is null
        or (approximate_age_years between 0 and 250)
      ) not valid;
  end if;
end $$;

create index if not exists idx_properties_catalog_characteristics
  on public.properties(status, stratum, property_age_category, includes_administration, has_parking);
