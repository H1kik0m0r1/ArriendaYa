-- ============================================================================
-- Migracion 0011: Remediacion Critica P0 de Seguridad, Integridad y Storage
-- ============================================================================
-- Fecha: 2026-12-02
-- Revision: 3 (cierre controlado Fase 1 — incorpora H-01..H-04)
-- Tipo: Aditiva / incremental, idempotente, NO destructiva (no elimina tablas,
--       usuarios, contratos, pagos, firmas ni registros historicos).
--
-- PROBLEMAS QUE RESUELVE:
--   1. [SEC-P0-01 + H-03] profiles: elimina politica FOR ALL ("profiles self")
--      que permitia DELETE + INSERT para auto-escalar a 'admin' o evadir suspension;
--      retira el bypass pg_trigger_depth() > 1 de protect_profile_insert() y
--      reafirma/endurece protect_profile_sensitive_fields() (protege created_at e
--      impide revertir accepted_terms de true a false).
--   2. [DB-P0-01 + Politicas heredadas 42501] is_admin() / properties / tablas
--      y Storage heredados (0004/0006/0007):
--      - Mantiene is_admin() revocada para public/anon (solo authenticated/service_role).
--      - Separa public.properties en TO anon (sin is_admin()) y TO authenticated.
--      - Restringe a TO authenticated TODAS las politicas heredadas de 0004/0006/0007
--        que invocan public.is_admin() o public.is_request_participant(), evitando
--        errores 42501 en accesos anonimos (incluido storage.objects / property-images).
--   3. [SEC-P0-02 + Integridad Contratos/Solicitudes] contracts & rental_requests:
--      - Endurece validate_contract_insert() exigiendo rol owner/admin activo,
--        solicitud aceptada, estado pending_signatures y firmas nulas.
--      - Unifica orden de bloqueo FOR UPDATE (properties -> rental_requests) en
--        validate_contract_insert(), protect_signed_contracts() y
--        accept_request_and_create_contract() para evitar deadlocks AB-BA (40P01).
--      - Limita el bypass de protect_signed_contracts() exclusivamente a service_role
--        (ni siquiera un admin puede alterar terminos/fechas de contratos firmados).
--      - Acota set_config('arriendaya.internal_contract_activation', ...) en
--        on_contract_activated() unicamente al UPDATE de rental_requests y congela
--        todas las columnas no relacionadas en la rama 1 de
--        enforce_rental_request_transitions().
--      - Crea RPC atomico public.accept_request_and_create_contract() con limite
--        de 20.000 caracteres en p_default_terms y EXECUTE solo para authenticated.
--      - Agrega indices unicos en contracts(request_id) y contracts(property_id)
--        para contratos activos/pendientes.
--   4. [SEC-P0-03 + 22P02] Storage privado (signatures, payment-receipts,
--      identity-documents, request-documents, profile-avatars, personal-documents):
--      - Reemplaza TODOS los cast ::uuid protegidos por AND con CASE WHEN seguro
--        para eliminar crashes 22P02 en PostgreSQL.
--      - Retira INSERT/UPDATE/DELETE directos para authenticated en signatures
--        (toda firma pasa exclusivamente por POST /api/contracts/[id]/sign con
--        validacion de magic bytes PNG y service_role).
--      - Exige suspended_at is null en politicas SELECT de buckets privados.
--      - Configura limites de tamano y MIME en todos los buckets privados,
--        incluido profile-avatars (5 MB, JPEG/PNG/WebP).
--   5. [SEC-P0-04 + H-01/H-02/H-04] payments + payment-receipts:
--      - Elimina politica FOR ALL en payments y revoca DELETE a clientes.
--      - Agrega CHECK idempotente chk_payments_status_domain sobre el dominio
--        real ('pendiente', 'comprobante_enviado', 'confirmado', 'rechazado').
--      - Endurece protect_payments(): valida formato y existencia real en
--        storage.objects ('payment-receipts') de receipt_url, impide sustituir o
--        borrar un comprobante enviado, vuelve inmutables los estados finales
--        ('confirmado' y 'rechazado'), valida transiciones del propietario y
--        retira el bypass de public.is_admin() (solo service_role).
--      - Endurece prevent_payment_delete() impidiendo borrar pagos en estado
--        'confirmado' o 'rechazado' incluso con service_role.
--      - Define RLS sin UPDATE/DELETE en storage.objects para payment-receipts
--        e identity-documents.
--   6. [BUG-01] Documentos personales del usuario: crea tabla
--      public.user_personal_documents con REVOKE explicito a public/anon y
--      bucket privado 'personal-documents' con RLS estricto por propietario.
--
-- OBJETOS MODIFICADOS / CREADOS:
--   - Policies en: public.profiles, public.properties, public.contracts,
--     public.payments, public.notifications, public.owner_invitations,
--     public.activity_log, public.owner_verifications, public.platform_settings,
--     public.rental_requests, public.request_documents,
--     public.user_personal_documents, storage.objects.
--   - Triggers/Funciones: protect_profile_insert(),
--     protect_profile_sensitive_fields(), validate_contract_insert(),
--     protect_signed_contracts(), on_contract_activated(),
--     enforce_rental_request_transitions(), accept_request_and_create_contract(),
--     protect_payments(), prevent_payment_delete(), properties_within_radius().
--   - Restricciones/Indices: chk_payments_status_domain,
--     idx_contracts_request_id_unique, idx_contracts_property_active_unique,
--     idx_user_personal_documents_user_uploaded.
--   - Buckets: signatures, request-documents, payment-receipts, identity-documents,
--     profile-avatars y personal-documents.
--
-- RIESGOS Y PRECONDICIONES ANTES DE EJECUTAR EN SUPABASE:
--   - Verificar que no existan contratos duplicados para un mismo request_id ni
--     dos contratos simultaneos en ('pending_signatures','active','expiring','renewed')
--     sobre la misma property_id (verificado limpio en staging: 2 filas).
--   - Verificar que todos los registros de public.payments tengan status en
--     ('pendiente','comprobante_enviado','confirmado','rechazado') antes de
--     agregar chk_payments_status_domain (verificado limpio en staging: 2 filas).
--   - La subida de firmas de contratos requiere SUPABASE_SERVICE_ROLE_KEY activa
--     en el servidor (POST /api/contracts/[id]/sign devuelve 503 sin fallback).
--   - Reversibilidad: politicas, funciones, triggers y user_personal_documents
--     pueden revertirse sin perdida de datos historicos.
-- ============================================================================

-- ============================================================================
-- 1. PROFILES: BLOQUEAR ESCALADA DE PRIVILEGIOS VIA DELETE + INSERT
-- ============================================================================

drop policy if exists "profiles self" on public.profiles;
drop policy if exists "profiles self select" on public.profiles;
drop policy if exists "profiles self update" on public.profiles;
drop policy if exists "profiles admin read" on public.profiles;

create policy "profiles self select"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);

create policy "profiles self update"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id and suspended_at is null)
  with check (auth.uid() = id);

create policy "profiles admin read"
  on public.profiles
  for select
  to authenticated
  using (public.is_admin());

-- El alta de perfiles ocurre exclusivamente desde handle_new_user() (SECURITY DEFINER)
revoke insert, delete on public.profiles from anon, authenticated;

create or replace function public.protect_profile_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Permitir inserciones internas exclusivamente desde service_role o procesos internos
  -- de Postgres/Supabase Auth (handle_new_user en auth.users). Sin bypass por pg_trigger_depth().
  if current_setting('role', true) = 'service_role'
     or session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin') then
    return new;
  end if;

  -- Defensa en profundidad si algun rol intentara insertar directamente
  if new.role::text <> 'tenant' then
    raise exception 'No tienes permisos para crear un perfil con rol %', new.role;
  end if;
  if new.suspended_at is not null or new.suspended_reason is not null or new.suspended_by is not null then
    raise exception 'No tienes permisos para definir campos de suspension al crear el perfil';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_insert on public.profiles;
create trigger trg_protect_profile_insert
  before insert on public.profiles
  for each row execute function public.protect_profile_insert();

-- Reafirmar y endurecer protect_profile_sensitive_fields() (H-03):
-- conserva las protecciones de 0004/0006 y agrega proteccion de created_at y accepted_terms.
create or replace function public.protect_profile_sensitive_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_setting('role', true) = 'service_role' or public.is_admin() then
    -- Impedir que un administrador se suspenda o reactive a si mismo
    if auth.uid() is not null
       and old.id = auth.uid()
       and new.suspended_at is distinct from old.suspended_at then
      raise exception 'Un administrador no puede suspender o reactivar su propia cuenta';
    end if;

    -- Impedir suspender o degradar al ultimo administrador activo
    if old.role = 'admin'
       and old.suspended_at is null
       and (new.suspended_at is not null or new.role is distinct from 'admin') then
      if not exists (
        select 1
        from public.profiles p
        where p.id <> old.id
          and p.role = 'admin'
          and p.suspended_at is null
      ) then
        raise exception 'No se puede suspender o cambiar el rol del ultimo administrador activo';
      end if;
    end if;

    if new.created_at is distinct from old.created_at then
      raise exception 'La fecha de creacion del perfil no puede modificarse';
    end if;

    new.updated_at := now();
    return new;
  end if;

  if old.suspended_at is not null then
    raise exception 'Tu cuenta se encuentra suspendida y no puede modificar el perfil';
  end if;

  if new.role is distinct from old.role then
    raise exception 'No tienes permisos para cambiar el rol del perfil';
  end if;

  if new.email is distinct from old.email then
    raise exception 'El correo del perfil no puede modificarse directamente';
  end if;

  if new.suspended_at is distinct from old.suspended_at
     or new.suspended_reason is distinct from old.suspended_reason
     or new.suspended_by is distinct from old.suspended_by then
    raise exception 'No tienes permisos para modificar el estado de suspension';
  end if;

  if new.created_at is distinct from old.created_at then
    raise exception 'La fecha de creacion del perfil no puede modificarse';
  end if;

  if old.accepted_terms = true and new.accepted_terms is distinct from true then
    raise exception 'No es posible revertir la aceptacion de terminos y condiciones';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_sensitive_fields on public.profiles;
create trigger trg_protect_profile_sensitive_fields
  before update on public.profiles
  for each row execute function public.protect_profile_sensitive_fields();

-- ============================================================================
-- 2. PROPERTIES, is_admin() Y POLITICAS HEREDADAS (REPARAR 42501 PARA ANON)
-- ============================================================================

-- Mantener is_admin() protegida (revocada a public y anon, solo authenticated/service_role)
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

drop policy if exists "properties public read" on public.properties;
drop policy if exists "properties anon public read" on public.properties;
drop policy if exists "properties authenticated read" on public.properties;
drop policy if exists "properties admin update" on public.properties;

create policy "properties anon public read"
  on public.properties
  for select
  to anon
  using (status = 'published' and moderation_status = 'active');

create policy "properties authenticated read"
  on public.properties
  for select
  to authenticated
  using (
    (status = 'published' and moderation_status = 'active')
    or owner_id = auth.uid()
    or public.is_admin()
    or public.is_property_related_user(id)
  );

create policy "properties admin update"
  on public.properties
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Restringir a TO authenticated las politicas heredadas de 0004/0006/0007 que
-- invocan public.is_admin() o public.is_request_participant(), preservando
-- exactamente sus reglas de acceso legitimas.

drop policy if exists "notif self read update" on public.notifications;
create policy "notif self read update"
  on public.notifications
  for select
  to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "owner_invitations admin manage" on public.owner_invitations;
create policy "owner_invitations admin manage"
  on public.owner_invitations
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "activity_log admin read" on public.activity_log;
create policy "activity_log admin read"
  on public.activity_log
  for select
  to authenticated
  using (public.is_admin());

drop policy if exists "owner_verifications admin all" on public.owner_verifications;
create policy "owner_verifications admin all"
  on public.owner_verifications
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "platform_settings admin read" on public.platform_settings;
create policy "platform_settings admin read"
  on public.platform_settings
  for select
  to authenticated
  using (public.is_admin());

drop policy if exists "requests participants select" on public.rental_requests;
create policy "requests participants select"
  on public.rental_requests
  for select
  to authenticated
  using (
    public.is_admin()
    or tenant_id = auth.uid()
    or exists (
      select 1
      from public.properties p
      where p.id = property_id
        and p.owner_id = auth.uid()
    )
  );

drop policy if exists "requests participants update" on public.rental_requests;
create policy "requests participants update"
  on public.rental_requests
  for update
  to authenticated
  using (
    public.is_admin()
    or tenant_id = auth.uid()
    or exists (
      select 1
      from public.properties p
      where p.id = property_id
        and p.owner_id = auth.uid()
    )
  )
  with check (
    public.is_admin()
    or tenant_id = auth.uid()
    or exists (
      select 1
      from public.properties p
      where p.id = property_id
        and p.owner_id = auth.uid()
    )
  );

drop policy if exists "docs owner update" on public.request_documents;
create policy "docs owner update"
  on public.request_documents
  for update
  to authenticated
  using (public.is_request_participant(request_id))
  with check (public.is_request_participant(request_id));

-- Alinear properties_within_radius para filtrar tambien moderation_status = 'active'
create or replace function public.properties_within_radius(lat double precision, lng double precision, radius_km double precision)
returns setof public.properties
language sql
stable
set search_path = public, extensions
as $$
  select *
  from public.properties
  where status = 'published'
    and moderation_status = 'active'
    and latitude is not null
    and longitude is not null
    and extensions.ST_DWithin(
      extensions.ST_SetSRID(extensions.ST_MakePoint(longitude, latitude), 4326)::extensions.geography,
      extensions.ST_SetSRID(extensions.ST_MakePoint(lng, lat), 4326)::extensions.geography,
      radius_km * 1000
    );
$$;

-- ============================================================================
-- 3. CONTRACTS & RENTAL_REQUESTS: INTEGRIDAD, UNICIDAD, FIRMAS Y ACTIVACION DUAL
-- ============================================================================

-- Eliminar cualquier trigger legado de 0003 si siguiera presente
drop trigger if exists trg_protect_contract_fields on public.contracts;

-- Revocar DELETE a clientes (los contratos son registro historico/legal)
revoke delete on public.contracts from anon, authenticated;

-- Permitir lectura administrativa sobre contracts sin alterar acceso de participantes
drop policy if exists "contracts admin select" on public.contracts;
create policy "contracts admin select"
  on public.contracts
  for select
  to authenticated
  using (public.is_admin());

-- Indices unicos para impedir contratos duplicados por solicitud o multiples activos por inmueble
create unique index if not exists idx_contracts_request_id_unique
  on public.contracts (request_id)
  where request_id is not null;

create unique index if not exists idx_contracts_property_active_unique
  on public.contracts (property_id)
  where status in ('pending_signatures', 'active', 'expiring', 'renewed');

-- 3.1 Endurecer validate_contract_insert() (orden de locks: properties -> rental_requests)
create or replace function public.validate_contract_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req record;
  v_prop record;
  v_actor record;
  v_is_service boolean;
begin
  v_is_service := (current_setting('role', true) = 'service_role');

  if not v_is_service then
    if auth.uid() is null then
      raise exception 'No autenticado para crear contratos';
    end if;

    select p.role, p.suspended_at
      into v_actor
    from public.profiles p
    where p.id = auth.uid();

    if not found then
      raise exception 'Perfil del usuario no encontrado';
    end if;
    if v_actor.suspended_at is not null then
      raise exception 'Tu cuenta esta suspendida y no puede crear contratos';
    end if;
    if v_actor.role::text not in ('owner', 'admin') then
      raise exception 'Solo propietarios o administradores activos pueden crear contratos';
    end if;
  end if;

  -- Orden canonico de bloqueo: 1) properties, 2) rental_requests
  select pr.id, pr.owner_id, pr.status, pr.moderation_status
    into v_prop
  from public.properties pr
  where pr.id = new.property_id
  for update;

  if not found or v_prop.owner_id <> new.owner_id then
    raise exception 'El owner_id del contrato debe coincidir con el propietario del inmueble';
  end if;

  if new.owner_id = new.tenant_id then
    raise exception 'El propietario y el inquilino del contrato no pueden ser el mismo usuario';
  end if;

  if v_prop.moderation_status <> 'active' then
    raise exception 'No se puede crear contrato para un inmueble con moderacion administrativa (%)', v_prop.moderation_status;
  end if;

  if v_prop.status in ('rented', 'archived') then
    raise exception 'No se puede crear contrato para un inmueble en estado %', v_prop.status;
  end if;

  if new.start_date is not null and new.end_date is not null and new.end_date < new.start_date then
    raise exception 'La fecha de fin del contrato no puede ser anterior a la fecha de inicio';
  end if;

  -- Impedir inserciones fraudulentas: siempre nace en pending_signatures y sin firmas
  if not v_is_service then
    if new.request_id is null then
      raise exception 'Todo contrato debe originarse desde una solicitud aceptada';
    end if;
    if new.status is distinct from 'pending_signatures' then
      raise exception 'Un contrato nuevo debe crearse exclusivamente en estado pending_signatures';
    end if;
    if new.owner_signature_url is not null
       or new.tenant_signature_url is not null
       or new.signed_at is not null then
      raise exception 'No se pueden insertar firmas ni fecha de firma al crear un contrato';
    end if;
    new.status := 'pending_signatures';
    new.owner_signature_url := null;
    new.tenant_signature_url := null;
    new.signed_at := null;
    new.reminder_month_sent := false;
    new.reminder_week_sent := false;
  end if;

  if new.request_id is not null then
    select r.id, r.property_id, r.tenant_id, r.status
      into v_req
    from public.rental_requests r
    where r.id = new.request_id
    for update;

    if not found then
      raise exception 'Solicitud asociada no encontrada';
    end if;
    if v_req.property_id <> new.property_id or v_req.tenant_id <> new.tenant_id then
      raise exception 'La solicitud no corresponde al inmueble o inquilino del contrato';
    end if;
    if v_req.status <> 'accepted' then
      raise exception 'No se puede crear contrato desde una solicitud en estado %', v_req.status;
    end if;

    if exists (
      select 1 from public.contracts c where c.request_id = new.request_id
    ) then
      raise exception 'Ya existe un contrato asociado a esta solicitud';
    end if;
  end if;

  if exists (
    select 1
    from public.contracts c
    where c.property_id = new.property_id
      and c.status in ('pending_signatures', 'active', 'expiring', 'renewed')
  ) then
    raise exception 'El inmueble ya tiene un contrato vigente o pendiente de firmas';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_contract_insert on public.contracts;
create trigger trg_validate_contract_insert
  before insert on public.contracts
  for each row execute function public.validate_contract_insert();

-- 3.2 Endurecer protect_signed_contracts() (orden de locks: properties -> rental_requests,
--     bypass restringido EXCLUSIVAMENTE a service_role)
create or replace function public.protect_signed_contracts()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_has_any_sig boolean;
  v_is_valid_renewal boolean;
  v_is_activating boolean;
  v_req record;
  v_prop record;
  v_actor_suspended timestamptz;
  v_sig_pattern text;
begin
  -- Inmutabilidad estricta de partes y vinculos para todo rol distinto de service_role
  if current_setting('role', true) <> 'service_role' then
    if new.owner_id is distinct from old.owner_id
       or new.tenant_id is distinct from old.tenant_id
       or new.property_id is distinct from old.property_id
       or new.request_id is distinct from old.request_id then
      raise exception 'No es posible modificar las partes ni el inmueble de un contrato';
    end if;
  end if;

  -- Inmutabilidad absoluta de firmas una vez registradas (aplica a TODOS los roles)
  if old.owner_signature_url is not null and new.owner_signature_url is distinct from old.owner_signature_url then
    raise exception 'La firma del propietario no puede modificarse ni eliminarse';
  end if;
  if old.tenant_signature_url is not null and new.tenant_signature_url is distinct from old.tenant_signature_url then
    raise exception 'La firma del inquilino no puede modificarse ni eliminarse';
  end if;

  -- Validar formato y existencia real en Storage cuando se registra una firma nueva
  if new.owner_signature_url is distinct from old.owner_signature_url then
    if old.status <> 'pending_signatures' or new.owner_signature_url is null or length(trim(new.owner_signature_url)) = 0 then
      raise exception 'Firma del propietario invalida o contrato cerrado';
    end if;
    if current_setting('role', true) <> 'service_role' and auth.uid() <> old.owner_id then
      raise exception 'Solo el propietario puede registrar su firma';
    end if;
    v_sig_pattern := '^' || old.id::text || '/' || old.owner_id::text || '-owner-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.png$';
    if new.owner_signature_url !~ v_sig_pattern then
      raise exception 'Ruta de firma del propietario con formato invalido';
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'signatures'
        and o.name = new.owner_signature_url
    ) then
      raise exception 'El archivo de firma del propietario no existe en Storage privado';
    end if;
  end if;

  if new.tenant_signature_url is distinct from old.tenant_signature_url then
    if old.status <> 'pending_signatures' or new.tenant_signature_url is null or length(trim(new.tenant_signature_url)) = 0 then
      raise exception 'Firma del inquilino invalida o contrato cerrado';
    end if;
    if current_setting('role', true) <> 'service_role' and auth.uid() <> old.tenant_id then
      raise exception 'Solo el inquilino puede registrar su firma';
    end if;
    v_sig_pattern := '^' || old.id::text || '/' || old.tenant_id::text || '-tenant-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.png$';
    if new.tenant_signature_url !~ v_sig_pattern then
      raise exception 'Ruta de firma del inquilino con formato invalido';
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'signatures'
        and o.name = new.tenant_signature_url
    ) then
      raise exception 'El archivo de firma del inquilino no existe en Storage privado';
    end if;
  end if;

  v_is_activating := (
    old.status = 'pending_signatures'
    and (
      new.status = 'active'
      or (new.owner_signature_url is not null and new.tenant_signature_url is not null)
    )
  );

  if v_is_activating then
    if new.owner_signature_url is null or new.tenant_signature_url is null then
      raise exception 'El contrato solo puede activarse cuando ambas partes han firmado';
    end if;

    -- Orden canonico de bloqueo: 1) properties, 2) rental_requests
    select pr.id, pr.status, pr.moderation_status
      into v_prop
    from public.properties pr
    where pr.id = new.property_id
    for update;

    if not found then
      raise exception 'No se puede activar el contrato: inmueble asociado no encontrado';
    end if;
    if v_prop.moderation_status <> 'active' then
      raise exception 'No se puede activar el contrato porque el inmueble tiene moderacion administrativa (%)', v_prop.moderation_status;
    end if;

    if exists (
      select 1
      from public.contracts c
      where c.property_id = new.property_id
        and c.id <> old.id
        and c.status in ('active', 'expiring', 'renewed')
    ) then
      raise exception 'El inmueble ya cuenta con otro contrato activo';
    end if;

    if new.request_id is not null then
      select r.id, r.property_id, r.tenant_id, r.status
        into v_req
      from public.rental_requests r
      where r.id = new.request_id
      for update of r;

      if not found then
        raise exception 'No se puede activar el contrato: solicitud asociada no encontrada';
      end if;
      if v_req.property_id <> new.property_id or v_req.tenant_id <> new.tenant_id then
        raise exception 'La solicitud asociada no corresponde al inmueble o inquilino del contrato';
      end if;
      if v_req.status <> 'accepted' then
        raise exception 'No se puede activar el contrato porque la solicitud asociada esta en estado (%) y debe estar en accepted', v_req.status;
      end if;
    end if;
  end if;

  -- Rama privilegiada restringida EXCLUSIVAMENTE a service_role (un admin NO puede
  -- modificar clausulas, fechas ni estados de contratos firmados)
  if current_setting('role', true) = 'service_role' then
    if old.status = 'pending_signatures'
       and new.owner_signature_url is not null
       and new.tenant_signature_url is not null then
      new.signed_at := coalesce(old.signed_at, new.signed_at, now());
      new.status := 'active';
    end if;
    new.updated_at := now();
    return new;
  end if;

  -- Bloquear mutaciones de usuarios suspendidos con JWT aun vigente
  if auth.uid() is not null then
    select p.suspended_at into v_actor_suspended
    from public.profiles p
    where p.id = auth.uid();

    if v_actor_suspended is not null then
      raise exception 'Tu cuenta esta suspendida y no puede modificar contratos';
    end if;
  end if;

  v_has_any_sig := (old.owner_signature_url is not null)
                or (old.tenant_signature_url is not null)
                or (old.signed_at is not null)
                or (old.status::text <> 'pending_signatures');

  if new.signed_at is distinct from old.signed_at then
    raise exception 'La fecha de firma se asigna automaticamente al completarse ambas firmas';
  end if;

  if new.start_date is not null and new.end_date is not null and new.end_date < new.start_date then
    raise exception 'La fecha de fin del contrato no puede ser anterior a la fecha de inicio';
  end if;

  v_is_valid_renewal := (
    auth.uid() = old.owner_id
    and old.status in ('active', 'expiring', 'renewed')
    and new.status in ('active', 'renewed')
    and new.end_date is not null
    and (old.end_date is null or new.end_date > old.end_date)
    and new.reminder_month_sent = false
    and new.reminder_week_sent = false
  );

  if (new.reminder_month_sent is distinct from old.reminder_month_sent
      or new.reminder_week_sent is distinct from old.reminder_week_sent)
     and not v_is_valid_renewal then
    raise exception 'Los indicadores de recordatorio solo pueden gestionarse desde el servidor o al renovar';
  end if;

  if old.status = 'pending_signatures' then
    if new.status is distinct from old.status then
      raise exception 'El contrato no puede cambiar de estado manualmente; se activa al completarse ambas firmas';
    end if;

    if v_has_any_sig then
      if new.terms is distinct from old.terms then
        raise exception 'No se pueden modificar los terminos de un contrato con firma registrada';
      end if;
      if new.start_date is distinct from old.start_date then
        raise exception 'No se puede modificar la fecha de inicio de un contrato con firma registrada';
      end if;
      if new.end_date is distinct from old.end_date then
        raise exception 'No se puede modificar la fecha de fin de un contrato con firma registrada';
      end if;
    else
      if (new.terms is distinct from old.terms
          or new.start_date is distinct from old.start_date
          or new.end_date is distinct from old.end_date)
         and auth.uid() <> old.owner_id then
        raise exception 'Solo el propietario puede editar los terminos del contrato';
      end if;
    end if;

    -- Activacion automatica cuando firma cualquiera de las dos partes en segundo lugar
    if new.owner_signature_url is not null and new.tenant_signature_url is not null then
      new.signed_at := now();
      new.status := 'active';
    end if;
  else
    if new.terms is distinct from old.terms then
      raise exception 'No se pueden modificar los terminos de un contrato firmado';
    end if;
    if new.start_date is distinct from old.start_date then
      raise exception 'No se puede modificar la fecha de inicio de un contrato firmado';
    end if;

    if new.end_date is distinct from old.end_date then
      if not (auth.uid() = old.owner_id and old.status in ('active', 'expiring', 'renewed') and new.end_date is not null and (old.end_date is null or new.end_date > old.end_date)) then
        raise exception 'Solo el propietario puede extender la fecha fin al renovar un contrato activo';
      end if;
    end if;

    if new.status is distinct from old.status then
      if not (auth.uid() = old.owner_id and old.status in ('active', 'expiring', 'renewed') and new.status in ('suspended', 'renewed', 'active')) then
        raise exception 'Cambio de estado de contrato no permitido (% -> %)', old.status, new.status;
      end if;
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_protect_signed_contracts on public.contracts;
create trigger trg_protect_signed_contracts
  before update on public.contracts
  for each row execute function public.protect_signed_contracts();

-- 3.3 Endurecer on_contract_activated(): acota set_config() unicamente al UPDATE de rental_requests
create or replace function public.on_contract_activated()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prop_name text;
  v_req_status public.request_status;
begin
  if old.status is distinct from new.status and new.status = 'active' and old.status = 'pending_signatures' then
    select name into v_prop_name from public.properties where id = new.property_id;

    if new.request_id is not null then
      select status into v_req_status from public.rental_requests where id = new.request_id;
      if v_req_status is distinct from 'accepted' then
        raise exception 'Activacion abortada: la solicitud asociada (%) no se encuentra en estado accepted', new.request_id;
      end if;
    end if;

    update public.properties
      set status = 'rented', updated_at = now()
      where id = new.property_id;

    -- Marca contexto interno de activacion inmediatamente antes del UPDATE de rental_requests y lo limpia tras ejecutarlo
    perform set_config('arriendaya.internal_contract_activation', new.id::text, true);

    update public.rental_requests
      set status = 'property_rented', updated_at = now()
      where property_id = new.property_id
        and id is distinct from new.request_id
        and status in ('pending', 'first_accepted', 'docs_submitted', 'returned');

    perform set_config('arriendaya.internal_contract_activation', '', true);

    insert into public.notifications (user_id, type, title, message, link)
    values
      (new.owner_id, 'contract_active', 'Contrato activado', 'El contrato de "' || coalesce(v_prop_name, 'inmueble') || '" fue firmado por ambas partes.', '/contracts/' || new.id::text),
      (new.tenant_id, 'contract_active', 'Contrato activado', 'El contrato de "' || coalesce(v_prop_name, 'inmueble') || '" fue firmado por ambas partes.', '/contracts/' || new.id::text);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_on_contract_activated on public.contracts;
create trigger trg_on_contract_activated
  after update on public.contracts
  for each row execute function public.on_contract_activated();

-- 3.4 Endurecer rama 1 de enforce_rental_request_transitions() (congela TODAS las
--     columnas no relacionadas durante el cierre automatico a property_rented,
--     conservando intactas las ramas 2..6 de 0007)
create or replace function public.enforce_rental_request_transitions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_id uuid;
  v_is_admin boolean;
  v_cfg jsonb;
  v_filter2_docs_hours int;
  v_filter2_decision_hours int;
  v_effective_uid uuid;
begin
  -- Bloquear modificacion directa de metadata interna por cualquier usuario normal
  if new.property_id is distinct from old.property_id
     or new.tenant_id is distinct from old.tenant_id
     or new.created_at is distinct from old.created_at then
    raise exception 'No es posible reasignar la propiedad, el inquilino ni la fecha de creacion de una solicitud';
  end if;

  -- Inmutabilidad estricta de datos declarados, declaracion y firma (incluso para service_role/admin)
  if new.applicant_full_name is distinct from old.applicant_full_name
     or new.applicant_phone is distinct from old.applicant_phone
     or new.rental_reason is distinct from old.rental_reason
     or new.household_size is distinct from old.household_size
     or new.has_children is distinct from old.has_children
     or new.children_count is distinct from old.children_count
     or new.has_pets is distinct from old.has_pets
     or new.pets_type is distinct from old.pets_type
     or new.pets_count is distinct from old.pets_count
     or new.additional_info is distinct from old.additional_info
     or new.truth_declaration_accepted is distinct from old.truth_declaration_accepted
     or new.applicant_signature_url is distinct from old.applicant_signature_url then
    raise exception 'Los datos personales declarados, la declaracion de veracidad y la firma son inmutables tras el envio';
  end if;

  -- 1. Activacion de contrato: cierre de solicitudes competidoras -> property_rented
  --    Congela todas las columnas excepto status y updated_at.
  if pg_trigger_depth() > 1
     and nullif(current_setting('arriendaya.internal_contract_activation', true), '') is not null
     and new.status = 'property_rented'
     and old.status in ('pending', 'first_accepted', 'docs_submitted', 'returned')
     and new.first_deadline is not distinct from old.first_deadline
     and new.second_deadline is not distinct from old.second_deadline
     and new.first_decision_at is not distinct from old.first_decision_at
     and new.first_reminder_sent is not distinct from old.first_reminder_sent
     and new.second_reminder_sent is not distinct from old.second_reminder_sent
     and new.rejection_reason is not distinct from old.rejection_reason
     and new.return_message is not distinct from old.return_message
     and new.cancelled_by_role is not distinct from old.cancelled_by_role
     and new.labor_profile is not distinct from old.labor_profile
     and new.has_cosigner is not distinct from old.has_cosigner
     and new.cosigner_requires_property is not distinct from old.cosigner_requires_property
     and new.desired_duration_value is not distinct from old.desired_duration_value
     and new.desired_duration_unit is not distinct from old.desired_duration_unit
     and exists (
       select 1
       from public.contracts c
       where c.id::text = current_setting('arriendaya.internal_contract_activation', true)
         and c.property_id = old.property_id
         and c.status = 'active'
     ) then
    new.updated_at := now();
    return new;
  end if;

  -- 2. Vencimiento automatico y recordatorios desde process_request_deadlines()
  if auth.uid() is null
     and (current_setting('role', true) = 'service_role' or session_user in ('postgres', 'supabase_admin'))
     and nullif(current_setting('arriendaya.internal_deadline_job', true), '') = 'active'
     and new.labor_profile is not distinct from old.labor_profile
     and new.has_cosigner is not distinct from old.has_cosigner
     and new.cosigner_requires_property is not distinct from old.cosigner_requires_property
     and new.desired_duration_value is not distinct from old.desired_duration_value
     and new.desired_duration_unit is not distinct from old.desired_duration_unit
     and new.first_deadline is not distinct from old.first_deadline
     and new.second_deadline is not distinct from old.second_deadline
     and new.first_decision_at is not distinct from old.first_decision_at
     and new.return_message is not distinct from old.return_message
     and new.cancelled_by_role is not distinct from old.cancelled_by_role
     and (
       (
         new.status = 'expired'
         and new.first_reminder_sent is not distinct from old.first_reminder_sent
         and new.second_reminder_sent is not distinct from old.second_reminder_sent
         and (
           (
             old.status = 'pending'
             and old.first_deadline is not null
             and old.first_deadline <= now()
             and new.rejection_reason is not distinct from coalesce(old.rejection_reason, 'Vencida automaticamente por cumplimiento del plazo de Filtro 1')
           )
           or (
             old.status in ('first_accepted', 'docs_submitted', 'returned')
             and old.second_deadline is not null
             and old.second_deadline <= now()
             and new.rejection_reason is not distinct from coalesce(old.rejection_reason, 'Vencida automaticamente por cumplimiento del plazo de Filtro 2')
           )
         )
       )
       or (
         new.status is not distinct from old.status
         and new.rejection_reason is not distinct from old.rejection_reason
         and (
           (old.status = 'pending' and old.first_reminder_sent = false and new.first_reminder_sent = true and new.second_reminder_sent is not distinct from old.second_reminder_sent)
           or (
             old.status in ('first_accepted', 'docs_submitted', 'returned')
             and old.second_reminder_sent = false
             and new.second_reminder_sent = true
             and new.first_reminder_sent is not distinct from old.first_reminder_sent
           )
         )
       )
     ) then
    new.updated_at := now();
    return new;
  end if;

  -- 3. Rollback compensatorio limitado de second_accept (autorizado exclusivamente por RPC rollback_second_accept en misma transaccion)
  if current_setting('role', true) = 'service_role'
     and nullif(current_setting('arriendaya.internal_second_accept_rollback', true), '') = old.id::text
     and old.status = 'accepted'
     and new.status in ('docs_submitted', 'returned')
     and new.labor_profile is not distinct from old.labor_profile
     and new.has_cosigner is not distinct from old.has_cosigner
     and new.cosigner_requires_property is not distinct from old.cosigner_requires_property
     and new.desired_duration_value is not distinct from old.desired_duration_value
     and new.desired_duration_unit is not distinct from old.desired_duration_unit
     and new.first_deadline is not distinct from old.first_deadline
     and new.second_deadline is not distinct from old.second_deadline
     and new.first_decision_at is not distinct from old.first_decision_at
     and new.rejection_reason is not distinct from old.rejection_reason
     and new.return_message is not distinct from old.return_message
     and new.cancelled_by_role is not distinct from old.cancelled_by_role
     and new.first_reminder_sent is not distinct from old.first_reminder_sent
     and new.second_reminder_sent is not distinct from old.second_reminder_sent
     and not exists (
       select 1 from public.contracts c where c.request_id = old.id
     ) then
    new.updated_at := now();
    return new;
  end if;

  -- 4. Operaciones administrativas excepcionales (sesion admin verificada o RPC admin_override_rental_request en misma transaccion)
  v_is_admin := public.is_admin();
  if v_is_admin
     or (
       current_setting('role', true) = 'service_role'
       and nullif(current_setting('arriendaya.admin_override_actor_id', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       and exists (
         select 1
         from public.profiles adm
         where adm.id = (
           case
             when nullif(current_setting('arriendaya.admin_override_actor_id', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
             then (current_setting('arriendaya.admin_override_actor_id', true))::uuid
             else null
           end
         )
           and adm.role::text = 'admin'
           and adm.suspended_at is null
       )
     ) then
    if new.status = 'rejected' and old.status is distinct from 'rejected' then
      new.cancelled_by_role := coalesce(new.cancelled_by_role, 'admin');
    end if;
    new.updated_at := now();
    return new;
  end if;

  -- Las transiciones normales de inquilino/propietario se ejecutan siempre con sesion JWT autenticada (auth.uid()).
  v_effective_uid := auth.uid();
  if v_effective_uid is null then
    raise exception 'No autorizado para modificar esta solicitud sin actor autenticado';
  end if;

  -- Impedir que el cliente manipule cancelled_by_role manualmente
  if new.cancelled_by_role is distinct from old.cancelled_by_role then
    raise exception 'El autor de cancelacion es asignado exclusivamente por el servidor';
  end if;

  select p.owner_id into v_owner_id
  from public.properties p
  where p.id = old.property_id;

  if old.status in ('accepted', 'rejected', 'expired', 'property_rented') then
    raise exception 'La solicitud se encuentra en estado final (%) y no admite modificaciones', old.status;
  end if;

  -- Bloquear avance si el plazo de la etapa vigente ya expiro
  if old.status = 'pending' and old.first_deadline is not null and old.first_deadline <= now() then
    raise exception 'El plazo del Filtro 1 vencio y la solicitud no puede continuar avanzando';
  end if;

  if old.status in ('first_accepted', 'docs_submitted', 'returned')
     and old.second_deadline is not null
     and old.second_deadline <= now() then
    raise exception 'El plazo del Filtro 2 vencio y la solicitud no puede continuar avanzando';
  end if;

  -- Impedir actualizaciones con el mismo estado para evitar manipulacion silenciosa de campos sensibles
  if old.status is not distinct from new.status then
    raise exception 'No se permiten actualizaciones sin transicion valida de estado';
  end if;

  select value into v_cfg
  from public.platform_settings
  where key = 'request_deadlines';

  v_filter2_docs_hours := greatest(coalesce(nullif(v_cfg->>'filter2_docs_days', '')::int, 5), 1) * 24;
  v_filter2_decision_hours := greatest(coalesce(nullif(v_cfg->>'filter2_decision_days', '')::int, 5), 1) * 24;

  -- 5. Transiciones normales del inquilino solicitante
  if v_effective_uid = old.tenant_id then
    if new.first_deadline is distinct from old.first_deadline
       or new.second_deadline is distinct from old.second_deadline
       or new.first_decision_at is distinct from old.first_decision_at
       or new.first_reminder_sent is distinct from old.first_reminder_sent
       or new.second_reminder_sent is distinct from old.second_reminder_sent
       or new.return_message is distinct from old.return_message then
      raise exception 'El inquilino no puede modificar plazos, fechas de decision, devoluciones ni banderas de recordatorio';
    end if;

    if old.status in ('first_accepted', 'returned') and new.status = 'docs_submitted' then
      if new.rejection_reason is distinct from old.rejection_reason then
        raise exception 'No puedes alterar el motivo de rechazo al enviar documentos';
      end if;
      new.second_deadline := now() + make_interval(hours => v_filter2_decision_hours);
      new.second_reminder_sent := false;
      new.updated_at := now();
      return new;
    end if;

    if old.status in ('pending', 'first_accepted', 'docs_submitted', 'returned') and new.status = 'rejected' then
      if new.labor_profile is distinct from old.labor_profile
         or new.has_cosigner is distinct from old.has_cosigner
         or new.cosigner_requires_property is distinct from old.cosigner_requires_property
         or new.desired_duration_value is distinct from old.desired_duration_value
         or new.desired_duration_unit is distinct from old.desired_duration_unit then
        raise exception 'No puedes alterar informacion laboral o de duracion al cancelar la solicitud';
      end if;
      new.cancelled_by_role := 'tenant';
      new.updated_at := now();
      return new;
    end if;

    raise exception 'Transicion de solicitud no permitida para inquilino (% -> %)', old.status, new.status;
  end if;

  -- 6. Transiciones normales del propietario del inmueble
  if v_effective_uid = v_owner_id then
    if new.labor_profile is distinct from old.labor_profile
       or new.has_cosigner is distinct from old.has_cosigner
       or new.cosigner_requires_property is distinct from old.cosigner_requires_property
       or new.desired_duration_value is distinct from old.desired_duration_value
       or new.desired_duration_unit is distinct from old.desired_duration_unit then
      raise exception 'El propietario no puede alterar la informacion laboral o de duracion declarada por el inquilino';
    end if;

    if new.first_deadline is distinct from old.first_deadline
       or new.first_reminder_sent is distinct from old.first_reminder_sent
       or new.second_deadline is distinct from old.second_deadline
       or new.second_reminder_sent is distinct from old.second_reminder_sent then
      raise exception 'El propietario no puede manipular directamente los plazos o banderas de recordatorio';
    end if;

    if old.status = 'pending' and new.status in ('first_accepted', 'rejected') then
      new.first_decision_at := now();
      if new.status = 'first_accepted' then
        if new.rejection_reason is distinct from old.rejection_reason
           or new.return_message is distinct from old.return_message then
          raise exception 'No puedes fijar mensajes de rechazo o devolucion al aprobar el Filtro 1';
        end if;
        new.second_deadline := now() + make_interval(hours => v_filter2_docs_hours);
        new.second_reminder_sent := false;
      else
        new.cancelled_by_role := 'owner';
      end if;
      new.updated_at := now();
      return new;
    end if;

    if new.first_decision_at is distinct from old.first_decision_at then
      raise exception 'No es posible modificar la fecha de decision del Filtro 1 en etapas posteriores';
    end if;

    if old.status = 'docs_submitted' and new.status = 'returned' then
      if new.return_message is null or length(trim(new.return_message)) = 0 then
        raise exception 'Debes indicar el motivo o correcciones requeridas al devolver la solicitud';
      end if;
      if new.rejection_reason is distinct from old.rejection_reason then
        raise exception 'No puedes fijar motivo de rechazo al devolver documentos';
      end if;
      new.second_deadline := now() + make_interval(hours => v_filter2_docs_hours);
      new.second_reminder_sent := false;
      new.updated_at := now();
      return new;
    end if;

    if old.status in ('docs_submitted', 'returned') and new.status in ('accepted', 'rejected') then
      if new.status = 'accepted' and new.rejection_reason is distinct from old.rejection_reason then
        raise exception 'No puedes fijar motivo de rechazo al aceptar definitivamente';
      end if;
      if new.status = 'rejected' then
        new.cancelled_by_role := 'owner';
      end if;
      new.updated_at := now();
      return new;
    end if;

    if old.status = 'first_accepted' and new.status = 'rejected' then
      new.cancelled_by_role := 'owner';
      new.updated_at := now();
      return new;
    end if;

    raise exception 'Transicion de solicitud no permitida para propietario (% -> %)', old.status, new.status;
  end if;

  raise exception 'No autorizado para cambiar el estado de esta solicitud';
end;
$$;

-- 3.5 RPC atomico para second_accept + creacion de contrato en una sola transaccion
--     - SECURITY DEFINER necesario para permitir que un admin activo cree el contrato
--       (RLS "contracts owner insert" exige owner_id = auth.uid()).
--     - Orden canonico de bloqueos FOR UPDATE: 1) properties, 2) rental_requests.
--     - Valida rol owner/admin, no suspension, limite de 20.000 chars y EXECUTE solo authenticated.
create or replace function public.accept_request_and_create_contract(
  p_request_id uuid,
  p_default_terms text default 'Contrato de arriendo básico. El arrendatario se compromete a pagar la renta puntualmente y a cuidar el inmueble.'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_id uuid;
  v_actor record;
  v_is_admin boolean;
  v_property_id uuid;
  v_req record;
  v_prop record;
  v_contract_id uuid;
  v_terms text;
begin
  v_actor_id := auth.uid();
  if v_actor_id is null then
    raise exception 'No autenticado';
  end if;

  select p.role, p.suspended_at
    into v_actor
  from public.profiles p
  where p.id = v_actor_id;

  if not found then
    raise exception 'Perfil del usuario no encontrado';
  end if;

  if v_actor.suspended_at is not null then
    raise exception 'Tu cuenta esta suspendida y no puede realizar esta operacion';
  end if;

  if v_actor.role::text not in ('owner', 'admin') then
    raise exception 'Solo propietarios o administradores activos pueden aceptar definitivamente una solicitud';
  end if;

  v_is_admin := (v_actor.role::text = 'admin');

  v_terms := coalesce(
    nullif(trim(coalesce(p_default_terms, '')), ''),
    'Contrato de arriendo básico. El arrendatario se compromete a pagar la renta puntualmente y a cuidar el inmueble.'
  );

  if length(v_terms) > 20000 then
    raise exception 'Los terminos del contrato exceden el limite maximo permitido de 20000 caracteres';
  end if;

  -- Lectura inicial sin bloqueo solo para resolver property_id y respetar el orden canonico de locks
  select r.property_id
    into v_property_id
  from public.rental_requests r
  where r.id = p_request_id;

  if not found or v_property_id is null then
    raise exception 'Solicitud no encontrada';
  end if;

  -- Orden canonico de bloqueo: 1) properties FOR UPDATE, 2) rental_requests FOR UPDATE
  select pr.id, pr.owner_id, pr.status, pr.moderation_status
    into v_prop
  from public.properties pr
  where pr.id = v_property_id
  for update;

  if not found then
    raise exception 'Propiedad asociada no encontrada';
  end if;

  select r.*
    into v_req
  from public.rental_requests r
  where r.id = p_request_id
  for update;

  if not found or v_req.property_id <> v_prop.id then
    raise exception 'Solicitud no encontrada o inconsistente con el inmueble';
  end if;

  if not v_is_admin and v_prop.owner_id <> v_actor_id then
    raise exception 'Solo el propietario del inmueble puede aceptar definitivamente esta solicitud';
  end if;

  if v_prop.moderation_status <> 'active' then
    raise exception 'No puedes aceptar solicitudes mientras el inmueble tenga moderacion administrativa (%)', v_prop.moderation_status;
  end if;

  if v_prop.status in ('rented', 'archived') then
    raise exception 'No puedes aceptar solicitudes para un inmueble en estado %', v_prop.status;
  end if;

  -- Idempotencia controlada si ya esta aceptada con contrato creado
  if v_req.status = 'accepted' then
    select c.id into v_contract_id
    from public.contracts c
    where c.request_id = v_req.id
    limit 1;

    if v_contract_id is not null then
      return jsonb_build_object(
        'request_id', v_req.id,
        'contract_id', v_contract_id,
        'status', 'accepted'
      );
    end if;
    raise exception 'La solicitud ya fue aceptada previamente sin contrato asociado';
  end if;

  if v_req.status not in ('docs_submitted', 'returned') then
    raise exception 'Una solicitud debe tener documentos en revision para aceptarse (estado actual: %)', v_req.status;
  end if;

  if v_req.second_deadline is not null and v_req.second_deadline <= now() then
    raise exception 'El plazo del Filtro 2 vencio y la solicitud no puede aceptarse';
  end if;

  if exists (
    select 1
    from public.contracts c
    where c.property_id = v_prop.id
      and c.status in ('pending_signatures', 'active', 'expiring', 'renewed')
  ) then
    raise exception 'El inmueble ya tiene un contrato pendiente de firmas o vigente';
  end if;

  -- Transicion protegida por trg_enforce_rental_request_transitions
  update public.rental_requests
    set status = 'accepted'
    where id = v_req.id;

  -- Insercion protegida por trg_validate_contract_insert (misma transaccion atomica)
  insert into public.contracts (
    request_id,
    property_id,
    tenant_id,
    owner_id,
    terms,
    status
  )
  values (
    v_req.id,
    v_prop.id,
    v_req.tenant_id,
    v_prop.owner_id,
    v_terms,
    'pending_signatures'
  )
  returning id into v_contract_id;

  return jsonb_build_object(
    'request_id', v_req.id,
    'contract_id', v_contract_id,
    'status', 'accepted'
  );
end;
$$;

-- Exige auth.uid(), por lo que EXECUTE se otorga exclusivamente a authenticated
revoke all on function public.accept_request_and_create_contract(uuid, text) from public, anon, service_role;
grant execute on function public.accept_request_and_create_contract(uuid, text) to authenticated;

-- ============================================================================
-- 4. PAYMENTS: PROHIBIR ELIMINACION DE PAGOS CONFIRMADOS / HISTORIAL
-- ============================================================================

drop policy if exists "payments participants" on public.payments;
drop policy if exists "payments participants select" on public.payments;
drop policy if exists "payments participants insert" on public.payments;
drop policy if exists "payments participants update" on public.payments;

create policy "payments participants select"
  on public.payments
  for select
  to authenticated
  using (
    tenant_id = auth.uid()
    or exists (
      select 1 from public.contracts c
      where c.id = contract_id and c.owner_id = auth.uid()
    )
    or public.is_admin()
  );

create policy "payments participants insert"
  on public.payments
  for insert
  to authenticated
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
    and (
      tenant_id = auth.uid()
      or exists (
        select 1 from public.contracts c
        where c.id = contract_id and c.owner_id = auth.uid()
      )
    )
  );

create policy "payments participants update"
  on public.payments
  for update
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
    and (
      tenant_id = auth.uid()
      or exists (
        select 1 from public.contracts c
        where c.id = contract_id and c.owner_id = auth.uid()
      )
    )
  )
  with check (
    tenant_id = auth.uid()
    or exists (
      select 1 from public.contracts c
      where c.id = contract_id and c.owner_id = auth.uid()
    )
  );

-- Revocar DELETE a clientes
revoke delete on public.payments from anon, authenticated;

-- H-04: Restriccion CHECK de dominio sobre payments.status (idempotente)
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'chk_payments_status_domain'
      and conrelid = 'public.payments'::regclass
  ) then
    alter table public.payments
      add constraint chk_payments_status_domain
      check (status in ('pendiente', 'comprobante_enviado', 'confirmado', 'rechazado'));
  end if;
end;
$$;

-- H-01, H-02 y H-04: Endurecer protect_payments()
--   - Valida dominio de status, formato y existencia en Storage de receipt_url.
--   - Impide al inquilino sustituir o borrar un comprobante ya enviado.
--   - Trata confirmado y rechazado como estados finales inmutables para participantes.
--   - Retira bypass de public.is_admin() (solo service_role para rollback interno).
create or replace function public.protect_payments()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_id uuid;
  v_tenant_id uuid;
  v_contract_status public.contract_status;
  v_receipt_pattern text;
begin
  if new.status is null or new.status not in ('pendiente', 'comprobante_enviado', 'confirmado', 'rechazado') then
    raise exception 'Estado de pago invalido (%)', coalesce(new.status, 'NULL');
  end if;

  -- Bypass reservado exclusivamente a service_role (ej. rollback compensatorio de notificacion);
  -- se retira public.is_admin() para evitar mutaciones sobre pagos confirmados/rechazados.
  if current_setting('role', true) = 'service_role' then
    return new;
  end if;

  if new.contract_id is null then
    raise exception 'El pago debe estar asociado a un contrato valido';
  end if;

  select c.owner_id, c.tenant_id, c.status
    into v_owner_id, v_tenant_id, v_contract_status
  from public.contracts c
  where c.id = new.contract_id;

  if v_owner_id is null then
    raise exception 'Contrato no encontrado';
  end if;

  v_receipt_pattern := '^' || v_tenant_id::text || '/' || new.contract_id::text || '/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(pdf|jpg|jpeg|png|webp)$';

  if tg_op = 'INSERT' then
    if v_contract_status not in ('active', 'expiring', 'renewed') then
      raise exception 'Solo se pueden registrar pagos en contratos activos';
    end if;
    if new.amount is null or new.amount <= 0 then
      raise exception 'El monto del pago debe ser mayor a cero';
    end if;
    if new.tenant_id is distinct from v_tenant_id then
      raise exception 'El pago debe corresponder al inquilino del contrato';
    end if;

    if auth.uid() = v_owner_id then
      new.status := 'pendiente';
      new.receipt_url := null;
      return new;
    elsif auth.uid() = v_tenant_id then
      if new.status not in ('pendiente', 'comprobante_enviado') then
        raise exception 'Un inquilino no puede registrar un pago como confirmado o rechazado';
      end if;
      if new.receipt_url is not null and length(trim(new.receipt_url)) > 0 then
        if new.receipt_url !~* v_receipt_pattern then
          raise exception 'Ruta de comprobante de pago con formato invalido';
        end if;
        if not exists (
          select 1 from storage.objects o
          where o.bucket_id = 'payment-receipts'
            and o.name = new.receipt_url
        ) then
          raise exception 'El comprobante de pago indicado no existe en Storage privado';
        end if;
        new.status := 'comprobante_enviado';
      else
        new.receipt_url := null;
        if new.status = 'comprobante_enviado' then
          raise exception 'Debes adjuntar un comprobante de pago valido';
        end if;
      end if;
      return new;
    else
      raise exception 'No autorizado para registrar pagos en este contrato';
    end if;
  end if;

  -- UPDATE: estados finales inmutables (confirmado y rechazado)
  if old.status in ('confirmado', 'rechazado') then
    raise exception 'Un pago en estado final (%) no puede modificarse', old.status;
  end if;

  if new.contract_id is distinct from old.contract_id
     or new.tenant_id is distinct from old.tenant_id
     or new.amount is distinct from old.amount
     or new.concept is distinct from old.concept
     or new.date is distinct from old.date then
    raise exception 'No se pueden alterar el contrato, inquilino, monto, concepto o fecha de un pago existente';
  end if;

  -- H-01: El comprobante es inmutable una vez enviado (no se puede sustituir ni borrar)
  if old.receipt_url is not null and new.receipt_url is distinct from old.receipt_url then
    raise exception 'El comprobante de pago no puede sustituirse ni eliminarse una vez enviado';
  end if;

  if auth.uid() = v_owner_id then
    if new.receipt_url is distinct from old.receipt_url then
      raise exception 'El propietario no puede modificar el comprobante del inquilino';
    end if;
    if old.status not in ('pendiente', 'comprobante_enviado') then
      raise exception 'El pago no se encuentra en un estado revisable (%)', old.status;
    end if;
    if new.status not in ('confirmado', 'rechazado') then
      raise exception 'El propietario solo puede confirmar o rechazar un pago pendiente o con comprobante';
    end if;
    if old.status = 'comprobante_enviado'
       and new.status = 'confirmado'
       and (old.receipt_url is null or length(trim(old.receipt_url)) = 0) then
      raise exception 'No se puede confirmar un pago con comprobante enviado sin archivo de comprobante';
    end if;
    return new;
  elsif auth.uid() = old.tenant_id then
    if old.status <> 'pendiente' then
      raise exception 'No puedes modificar un pago cuyo comprobante ya fue enviado o procesado';
    end if;
    if new.status not in ('pendiente', 'comprobante_enviado') then
      raise exception 'Solo el propietario puede confirmar o rechazar un pago';
    end if;
    if new.receipt_url is distinct from old.receipt_url then
      if new.receipt_url is null or length(trim(new.receipt_url)) = 0 then
        raise exception 'Debes adjuntar un comprobante de pago valido';
      end if;
      if new.receipt_url !~* v_receipt_pattern then
        raise exception 'Ruta de comprobante de pago con formato invalido';
      end if;
      if not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'payment-receipts'
          and o.name = new.receipt_url
      ) then
        raise exception 'El comprobante de pago indicado no existe en Storage privado';
      end if;
      new.status := 'comprobante_enviado';
    elsif new.status = 'comprobante_enviado' then
      raise exception 'Debes adjuntar un comprobante de pago valido';
    end if;
    return new;
  end if;

  raise exception 'No autorizado para actualizar este pago';
end;
$$;

drop trigger if exists trg_protect_payments on public.payments;
create trigger trg_protect_payments
  before insert or update on public.payments
  for each row execute function public.protect_payments();

create or replace function public.prevent_payment_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- H-04: Los estados finales (confirmado y rechazado) NUNCA pueden eliminarse,
  -- ni siquiera mediante operaciones de limpieza con service_role.
  if old.status in ('confirmado', 'rechazado') then
    raise exception 'Un pago en estado final (%) no puede eliminarse', old.status;
  end if;

  -- Solo se permite limpieza compensatoria desde service_role en estados no finales
  -- (ej. rollback inmediato en POST /api/payments si falla la notificacion).
  if current_setting('role', true) = 'service_role' then
    return old;
  end if;

  raise exception 'No es posible eliminar pagos registrados';
end;
$$;

drop trigger if exists trg_prevent_payment_delete on public.payments;
create trigger trg_prevent_payment_delete
  before delete on public.payments
  for each row execute function public.prevent_payment_delete();

-- ============================================================================
-- 5. STORAGE PRIVADO: BUCKETS, LIMITES Y POLITICAS SEGURAS (SIN 22P02 NI 42501)
-- ============================================================================

-- 5.1 Garantizar configuracion privada y limites en todos los buckets privados
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('signatures', 'signatures', false, 2097152, array['image/png']),
  ('request-documents', 'request-documents', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  ('payment-receipts', 'payment-receipts', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  ('identity-documents', 'identity-documents', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  ('profile-avatars', 'profile-avatars', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('personal-documents', 'personal-documents', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 5.2 signatures: solo SELECT autenticado no suspendido (participantes/admin).
--     SIN INSERT, UPDATE ni DELETE directos para clientes: toda subida de firma
--     pasa exclusivamente por POST /api/contracts/[id]/sign (magic bytes PNG + service_role).
drop policy if exists "Users manage own signatures" on storage.objects;
drop policy if exists "Contract participants access signatures" on storage.objects;
drop policy if exists "signatures participants select" on storage.objects;
drop policy if exists "signatures participant insert" on storage.objects;

create policy "signatures participants select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'signatures'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
    and (
      public.is_admin()
      or public.is_contract_participant(
        case
          when (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          then ((storage.foldername(name))[1])::uuid
          else null
        end
      )
      or (
        (storage.foldername(name))[1] = 'signatures'
        and public.is_contract_participant(
          case
            when (storage.foldername(name))[2] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
            then ((storage.foldername(name))[2])::uuid
            else null
          end
        )
      )
    )
  );

-- 5.3 payment-receipts: lectura participantes/admin no suspendidos, subida inquilino contrato activo,
--     SIN UPDATE ni DELETE para usuarios (preserva historial de comprobantes), CASE WHEN seguro
drop policy if exists "payment_receipts participants select" on storage.objects;
drop policy if exists "payment_receipts tenant insert" on storage.objects;

create policy "payment_receipts participants select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'payment-receipts'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
    and (
      public.is_admin()
      or exists (
        select 1
        from public.contracts c
        where c.id = (
          case
            when (storage.foldername(name))[2] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
            then ((storage.foldername(name))[2])::uuid
            else null
          end
        )
          and c.tenant_id = (
            case
              when (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              then ((storage.foldername(name))[1])::uuid
              else null
            end
          )
          and (c.tenant_id = auth.uid() or c.owner_id = auth.uid())
      )
    )
  );

create policy "payment_receipts tenant insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1
      from public.contracts c
      join public.profiles p on p.id = auth.uid() and p.suspended_at is null
      where c.id = (
        case
          when (storage.foldername(name))[2] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          then ((storage.foldername(name))[2])::uuid
          else null
        end
      )
        and c.tenant_id = auth.uid()
        and c.status in ('active', 'expiring', 'renewed')
    )
    and name ~ ('^' || auth.uid()::text || '/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(pdf|jpg|jpeg|png|webp)$')
  );

-- 5.4 identity-documents: lectura propietario/admin no suspendidos, subida propietario bajo su prefijo
drop policy if exists "identity_documents owner or admin select" on storage.objects;
drop policy if exists "identity_documents owner insert" on storage.objects;

create policy "identity_documents owner or admin select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'identity-documents'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
    )
  );

create policy "identity_documents owner insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'identity-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role::text = 'owner'
        and p.suspended_at is null
    )
    and name ~ ('^' || auth.uid()::text || '/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(pdf|jpg|jpeg|png|webp)$')
  );

-- 5.5 request-documents (heredadas de 0007): restringir a TO authenticated, CASE WHEN seguro
--     y exigir suspended_at is null en SELECT (evita 42501 en anon y 22P02 en ::uuid)
drop policy if exists "Request documents select authorized" on storage.objects;
drop policy if exists "Request documents insert filter2 docs" on storage.objects;
drop policy if exists "Request documents admin mutate" on storage.objects;
drop policy if exists "Request documents admin delete" on storage.objects;

create policy "Request documents select authorized"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'request-documents'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
    and (
      public.is_admin()
      or public.is_request_participant(
        case
          when split_part(name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          then (split_part(name, '/', 1))::uuid
          else null
        end
      )
    )
  );

create policy "Request documents insert filter2 docs"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'request-documents'
    and (
      public.is_admin()
      or (
        name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(pdf|jpg|jpeg|png|webp)$'
        and split_part(name, '/', 2) = auth.uid()::text
        and exists (
          select 1
          from public.rental_requests r
          join public.profiles p on p.id = auth.uid() and p.suspended_at is null
          where r.id = (
            case
              when split_part(name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              then (split_part(name, '/', 1))::uuid
              else null
            end
          )
            and r.tenant_id = auth.uid()
            and r.status in ('first_accepted', 'returned')
        )
      )
    )
  );

create policy "Request documents admin mutate"
  on storage.objects
  for update
  to authenticated
  using (bucket_id = 'request-documents' and public.is_admin())
  with check (bucket_id = 'request-documents' and public.is_admin());

create policy "Request documents admin delete"
  on storage.objects
  for delete
  to authenticated
  using (bucket_id = 'request-documents' and public.is_admin());

-- 5.6 profile-avatars (heredadas de 0007): restringir a TO authenticated y exigir
--     suspended_at is null en SELECT (evita 42501 en anon sobre storage.objects)
drop policy if exists "Profile avatars owner or admin select" on storage.objects;
drop policy if exists "Profile avatars owner insert" on storage.objects;
drop policy if exists "Profile avatars owner update" on storage.objects;
drop policy if exists "Profile avatars owner delete" on storage.objects;

create policy "Profile avatars owner or admin select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'profile-avatars'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
    and (
      public.is_admin()
      or (
        split_part(name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        and split_part(name, '/', 1) = auth.uid()::text
      )
    )
  );

create policy "Profile avatars owner insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'profile-avatars'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
    and split_part(name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    and split_part(name, '/', 1) = auth.uid()::text
    and split_part(name, '/', 2) ~ '^[a-zA-Z0-9._-]+$'
    and split_part(name, '/', 3) = ''
  );

create policy "Profile avatars owner update"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'profile-avatars'
    and (
      public.is_admin()
      or (
        split_part(name, '/', 1) = auth.uid()::text
        and exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.suspended_at is null
        )
      )
    )
  )
  with check (
    bucket_id = 'profile-avatars'
    and (
      public.is_admin()
      or (
        split_part(name, '/', 1) = auth.uid()::text
        and split_part(name, '/', 2) ~ '^[a-zA-Z0-9._-]+$'
        and split_part(name, '/', 3) = ''
      )
    )
  );

create policy "Profile avatars owner delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'profile-avatars'
    and (
      public.is_admin()
      or (
        split_part(name, '/', 1) = auth.uid()::text
        and exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.suspended_at is null
        )
      )
    )
  );

-- ============================================================================
-- 6. DOCUMENTOS PERSONALES PRIVADOS DEL USUARIO (BUG-01)
-- ============================================================================

create table if not exists public.user_personal_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  doc_type text not null check (length(trim(doc_type)) >= 2 and length(trim(doc_type)) <= 80),
  file_name text not null check (length(trim(file_name)) >= 1 and length(trim(file_name)) <= 255),
  file_path text not null unique,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  uploaded_at timestamptz not null default now()
);

create index if not exists idx_user_personal_documents_user_uploaded
  on public.user_personal_documents (user_id, uploaded_at desc);

alter table public.user_personal_documents enable row level security;

-- Principio de minimo privilegio sobre user_personal_documents (sin anon ni UPDATE)
revoke all on public.user_personal_documents from public, anon, authenticated;
grant select, insert, delete on public.user_personal_documents to authenticated;
grant all on public.user_personal_documents to service_role;

drop policy if exists "user_personal_documents self select" on public.user_personal_documents;
drop policy if exists "user_personal_documents self insert" on public.user_personal_documents;
drop policy if exists "user_personal_documents self delete" on public.user_personal_documents;

create policy "user_personal_documents self select"
  on public.user_personal_documents
  for select
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
  );

create policy "user_personal_documents self insert"
  on public.user_personal_documents
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
    and file_path ~ ('^' || auth.uid()::text || '/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(pdf|jpg|jpeg|png|webp)$')
  );

create policy "user_personal_documents self delete"
  on public.user_personal_documents
  for delete
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
  );

-- Politicas Storage para bucket personal-documents (estrictamente privado por usuario activo)
drop policy if exists "personal_documents self select" on storage.objects;
drop policy if exists "personal_documents self insert" on storage.objects;
drop policy if exists "personal_documents self delete" on storage.objects;

create policy "personal_documents self select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'personal-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
  );

create policy "personal_documents self insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'personal-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
    and name ~ ('^' || auth.uid()::text || '/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(pdf|jpg|jpeg|png|webp)$')
  );

create policy "personal_documents self delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'personal-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is null
    )
  );
