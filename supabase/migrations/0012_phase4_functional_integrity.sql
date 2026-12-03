-- ============================================================================
-- Migracion 0012: Integridad Funcional y Endurecimiento RLS (Fase 4)
-- ============================================================================
-- Fecha: 2026-12-03
-- Tipo: Aditiva / incremental, idempotente, NO destructiva (no elimina tablas,
--       usuarios, conversaciones, mensajes, solicitudes, visitas, gastos,
--       reportes ni verificaciones historicas).
--
-- OBJETIVO:
--   Reemplazar las politicas RLS FOR ALL heredadas (0001/0002/0003/0006/0011)
--   por politicas granulares (SELECT, INSERT, UPDATE, DELETE segun corresponda)
--   en seis tablas criticas, reforzadas con triggers BEFORE e integridad de datos:
--     1. public.visits
--     2. public.conversations
--     3. public.messages (+ columna sender_id anti-suplantacion)
--     4. public.expenses (+ CHECK amount > 0 compatible con historicos)
--     5. public.reports (cierra bypass de admin suspendido en 0002)
--     6. public.owner_verifications (bloquea DELETE y endurece reenvio)
--   Adicionalmente:
--     7. Indice unico parcial condicional en public.rental_requests para evitar
--        solicitudes activas duplicadas por (property_id, tenant_id) solo si
--        no existen duplicados historicos.
--     8. Indice no unico de consulta en public.conversations(owner_id, tenant_id, created_at desc)
--        sin imponer UNIQUE(owner_id, tenant_id) para no bloquear futuras
--        conversaciones multiples por inmueble/solicitud ni romper datos previos.
--
-- NOTAS DE COMPATIBILIDAD Y SEGURIDAD:
--   - No debilita ni revierte ninguna proteccion de 0011.
--   - No toca bootstrap (0009/0010), roles ni cuentas existentes.
--   - No agrega read_at en public.messages (sin funcionalidad frontend asociada).
--   - Todas las politicas nuevas aplican exclusivamente TO authenticated.
--   - Verifica explicitamente suspended_at is null tanto para usuarios activos
--     (public.is_active_user()) como para administradores (public.is_active_admin()).
-- ============================================================================

-- ============================================================================
-- 0. FUNCIONES AUXILIARES DEFENSIVAS (ESTADO ACTIVO Y RELACION VERIFICABLE)
-- ============================================================================

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.suspended_at is null
  );
$$;

revoke all on function public.is_active_user() from public, anon;
grant execute on function public.is_active_user() to authenticated, service_role;

-- Verifica tanto public.is_admin() como la condicion explicita de role='admin'
-- y suspended_at is null en public.profiles, sin asumir implementaciones previas.
create or replace function public.is_active_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin()
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role::text = 'admin'
        and p.suspended_at is null
    );
$$;

revoke all on function public.is_active_admin() from public, anon;
grant execute on function public.is_active_admin() to authenticated, service_role;

-- Comprueba que exista una relacion verificable real (contrato, solicitud,
-- visita o reserva) entre p_owner_id y p_tenant_id.
create or replace function public.has_owner_tenant_relation(
  p_owner_id uuid,
  p_tenant_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    p_owner_id is not null
    and p_tenant_id is not null
    and p_owner_id <> p_tenant_id
    -- Evita que cualquier usuario autenticado utilice el RPC publico para
    -- enumerar relaciones entre terceros. Solo un participante activo puede
    -- comprobar una relacion en la que el mismo interviene.
    and auth.uid() in (p_owner_id, p_tenant_id)
    and public.is_active_user()
    -- Asegura que ambos identificadores correspondan a perfiles activos con
    -- los roles correctos antes de permitir iniciar una conversacion.
    and exists (
      select 1 from public.profiles po
      where po.id = p_owner_id
        and po.role::text = 'owner'
        and po.suspended_at is null
    )
    and exists (
      select 1 from public.profiles pt
      where pt.id = p_tenant_id
        and pt.role::text = 'tenant'
        and pt.suspended_at is null
    )
    and (
      exists (
        select 1
        from public.contracts c
        where c.owner_id = p_owner_id
          and c.tenant_id = p_tenant_id
      )
      or exists (
        select 1
        from public.rental_requests r
        join public.properties p on p.id = r.property_id
        where p.owner_id = p_owner_id
          and r.tenant_id = p_tenant_id
      )
      or exists (
        select 1
        from public.visits v
        join public.properties p on p.id = v.property_id
        where p.owner_id = p_owner_id
          and v.tenant_id = p_tenant_id
      )
      or exists (
        select 1
        from public.reservations res
        join public.properties p on p.id = res.property_id
        where p.owner_id = p_owner_id
          and res.tenant_id = p_tenant_id
      )
    );
$$;

revoke all on function public.has_owner_tenant_relation(uuid, uuid) from public, anon;
grant execute on function public.has_owner_tenant_relation(uuid, uuid) to authenticated, service_role;

-- ============================================================================
-- 1. VISITS: REEMPLAZAR FOR ALL E IMPEDIR AUTO-APROBACION DEL INQUILINO
-- ============================================================================

drop policy if exists "visits participants" on public.visits;
drop policy if exists "visits tenant own" on public.visits;
drop policy if exists "visits owner read" on public.visits;
drop policy if exists "visits owner update" on public.visits;
drop policy if exists "visits participants select" on public.visits;
drop policy if exists "visits tenant insert" on public.visits;
drop policy if exists "visits participants update" on public.visits;

revoke delete on public.visits from anon, authenticated;

create policy "visits participants select"
  on public.visits
  for select
  to authenticated
  using (
    public.is_active_admin()
    or tenant_id = auth.uid()
    or exists (
      select 1
      from public.properties p
      where p.id = property_id
        and p.owner_id = auth.uid()
    )
  );

create policy "visits tenant insert"
  on public.visits
  for insert
  to authenticated
  with check (
    public.is_active_user()
    and tenant_id = auth.uid()
    and coalesce(status, 'solicitada') = 'solicitada'
    and exists (
      select 1
      from public.properties p
      where p.id = property_id
        and p.status = 'published'
        and coalesce(p.moderation_status, 'active') = 'active'
        and p.owner_id <> auth.uid()
    )
  );

create policy "visits participants update"
  on public.visits
  for update
  to authenticated
  using (
    public.is_active_admin()
    or (
      public.is_active_user()
      and (
        tenant_id = auth.uid()
        or exists (
          select 1
          from public.properties p
          where p.id = property_id
            and p.owner_id = auth.uid()
        )
      )
    )
  )
  with check (
    public.is_active_admin()
    or (
      public.is_active_user()
      and (
        (tenant_id = auth.uid() and status = 'cancelada')
        or (
          exists (
            select 1
            from public.properties p
            where p.id = property_id
              and p.owner_id = auth.uid()
          )
          and status in ('aprobada', 'rechazada', 'reprogramada', 'completada', 'cancelada')
        )
      )
    )
  );

create or replace function public.protect_visits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prop_owner uuid;
  v_prop_status text;
  v_prop_moderation text;
  v_actor uuid := auth.uid();
  v_is_admin boolean := false;
begin
  if current_setting('role', true) = 'service_role' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    raise exception 'Las visitas no pueden eliminarse directamente; cambia su estado a cancelada';
  end if;

  if v_actor is null then
    raise exception 'Se requiere autenticacion para gestionar visitas';
  end if;

  v_is_admin := public.is_active_admin();

  if not v_is_admin and not public.is_active_user() then
    raise exception 'Tu cuenta se encuentra suspendida y no puede gestionar visitas';
  end if;

  if tg_op = 'INSERT' then
    if not v_is_admin and new.tenant_id is distinct from v_actor then
      raise exception 'Solo puedes agendar visitas a tu propio nombre';
    end if;

    select p.owner_id, p.status::text, coalesce(p.moderation_status, 'active')
      into v_prop_owner, v_prop_status, v_prop_moderation
    from public.properties p
    where p.id = new.property_id;

    if v_prop_owner is null then
      raise exception 'Inmueble no encontrado para la visita';
    end if;

    if v_prop_owner = new.tenant_id then
      raise exception 'No puedes agendar una visita en tu propia propiedad';
    end if;

    if not v_is_admin and (v_prop_status <> 'published' or v_prop_moderation <> 'active') then
      raise exception 'La propiedad no esta disponible para visitas';
    end if;

    if not v_is_admin and coalesce(new.status, 'solicitada') <> 'solicitada' then
      raise exception 'Una visita nueva debe crearse en estado solicitada';
    end if;

    new.status := coalesce(new.status, 'solicitada');
    new.created_at := now();
    return new;
  end if;

  -- UPDATE
  if new.status is null
     or new.status not in ('solicitada', 'aprobada', 'rechazada', 'reprogramada', 'completada', 'cancelada') then
    raise exception 'Estado de visita invalido: %', coalesce(new.status, 'NULL');
  end if;

  if v_is_admin then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.property_id is distinct from old.property_id
     or new.tenant_id is distinct from old.tenant_id
     or new.created_at is distinct from old.created_at then
    raise exception 'Los identificadores y la fecha de creacion de la visita son inmutables';
  end if;

  select p.owner_id into v_prop_owner
  from public.properties p
  where p.id = old.property_id;

  -- Propietario del inmueble
  if v_prop_owner = v_actor then
    if new.name is distinct from old.name
       or new.phone is distinct from old.phone then
      raise exception 'El propietario no puede alterar los datos del solicitante de la visita';
    end if;

    if old.status in ('cancelada', 'rechazada', 'completada')
       and new.status is distinct from old.status then
      raise exception 'Una visita en estado final (%) no puede modificarse', old.status;
    end if;

    if new.status not in ('aprobada', 'rechazada', 'reprogramada', 'completada', 'cancelada') then
      raise exception 'Transicion de estado de visita no permitida para el propietario';
    end if;

    return new;
  end if;

  -- Inquilino solicitante: unicamente puede cancelar una visita no finalizada
  if old.tenant_id = v_actor then
    if new.name is distinct from old.name
       or new.phone is distinct from old.phone
       or new.date is distinct from old.date
       or new.papers is distinct from old.papers then
      raise exception 'El inquilino solo puede cancelar la visita sin alterar sus datos';
    end if;

    if new.status <> 'cancelada' then
      raise exception 'Un inquilino no puede aprobar ni cambiar una visita a estado %', new.status;
    end if;

    if old.status not in ('solicitada', 'aprobada', 'reprogramada') then
      raise exception 'La visita en estado % ya no puede cancelarse', old.status;
    end if;

    return new;
  end if;

  raise exception 'No autorizado para modificar esta visita';
end;
$$;

revoke all on function public.protect_visits() from public, anon, authenticated;

drop trigger if exists trg_protect_visits on public.visits;
create trigger trg_protect_visits
  before insert or update or delete on public.visits
  for each row execute function public.protect_visits();

-- ============================================================================
-- 2. CONVERSATIONS: REEMPLAZAR FOR ALL Y EXIGIR RELACION VERIFICABLE
-- ============================================================================

drop policy if exists "conversations participants" on public.conversations;
drop policy if exists "conversations participants select" on public.conversations;
drop policy if exists "conversations participant insert" on public.conversations;

revoke update, delete on public.conversations from anon, authenticated;

create policy "conversations participants select"
  on public.conversations
  for select
  to authenticated
  using (
    public.is_active_admin()
    or owner_id = auth.uid()
    or tenant_id = auth.uid()
  );

create policy "conversations participant insert"
  on public.conversations
  for insert
  to authenticated
  with check (
    public.is_active_user()
    and owner_id is not null
    and tenant_id is not null
    and owner_id <> tenant_id
    and (owner_id = auth.uid() or tenant_id = auth.uid())
    and public.has_owner_tenant_relation(owner_id, tenant_id)
  );

create or replace function public.protect_conversations()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_tenant_email text;
begin
  if current_setting('role', true) = 'service_role' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    raise exception 'Las conversaciones no pueden modificarse ni eliminarse directamente';
  end if;

  if v_actor is null or not public.is_active_user() then
    raise exception 'Tu cuenta debe estar activa para iniciar conversaciones';
  end if;

  if new.owner_id is null or new.tenant_id is null or new.owner_id = new.tenant_id then
    raise exception 'La conversacion requiere propietario e inquilino validos y distintos';
  end if;

  if new.owner_id <> v_actor and new.tenant_id <> v_actor and not public.is_active_admin() then
    raise exception 'Solo un participante autorizado puede crear la conversacion';
  end if;

  if not public.has_owner_tenant_relation(new.owner_id, new.tenant_id) then
    raise exception 'No existe una relacion verificable (solicitud, visita, reserva o contrato) entre las partes';
  end if;

  -- tenant_email es un campo heredado de la tabla; nunca confiar en el valor
  -- que envie el cliente. Se deriva del perfil real del inquilino.
  select p.email into v_tenant_email
  from public.profiles p
  where p.id = new.tenant_id
    and p.role::text = 'tenant'
    and p.suspended_at is null;

  if v_tenant_email is null then
    raise exception 'El perfil del inquilino no existe, no esta activo o no tiene correo';
  end if;

  new.tenant_email := v_tenant_email;
  new.created_at := now();
  return new;
end;
$$;

revoke all on function public.protect_conversations() from public, anon, authenticated;

drop trigger if exists trg_protect_conversations on public.conversations;
create trigger trg_protect_conversations
  before insert or update or delete on public.conversations
  for each row execute function public.protect_conversations();

-- Indice no unico para acelerar consultas por par (owner_id, tenant_id) sin
-- imponer UNIQUE(owner_id, tenant_id), preservando la posibilidad futura de
-- conversaciones multiples por inmueble/solicitud y compatibilidad con historicos.
create index if not exists idx_conversations_owner_tenant
  on public.conversations(owner_id, tenant_id, created_at desc);

-- ============================================================================
-- 3. MESSAGES: REEMPLAZAR FOR ALL, BLOQUEAR SUPLANTACION Y PROTEGER HISTORIAL
-- ============================================================================

-- Columna aditiva nullable para trazabilidad criptografica del remitente sin
-- alterar registros historicos existentes.
alter table public.messages
  add column if not exists sender_id uuid references public.profiles(id) on delete set null;

create index if not exists idx_messages_conversation_created
  on public.messages(conversation_id, created_at asc);

drop policy if exists "messages participants" on public.messages;
drop policy if exists "messages participants select" on public.messages;
drop policy if exists "messages participants insert" on public.messages;

revoke update, delete on public.messages from anon, authenticated;

create policy "messages participants select"
  on public.messages
  for select
  to authenticated
  using (
    public.is_active_admin()
    or exists (
      select 1
      from public.conversations c
      where c.id = conversation_id
        and (c.owner_id = auth.uid() or c.tenant_id = auth.uid())
    )
  );

create policy "messages participants insert"
  on public.messages
  for insert
  to authenticated
  with check (
    public.is_active_user()
    and (sender_id is null or sender_id = auth.uid())
    and text is not null
    and length(trim(text)) between 1 and 2000
    and exists (
      select 1
      from public.conversations c
      where c.id = conversation_id
        and (
          (c.owner_id = auth.uid() and (sender is null or sender = 'owner'))
          or (c.tenant_id = auth.uid() and (sender is null or sender = 'tenant'))
        )
    )
  );

create or replace function public.protect_messages()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conv public.conversations%rowtype;
  v_actor uuid := auth.uid();
  v_expected_sender text;
begin
  if current_setting('role', true) = 'service_role' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    raise exception 'Los mensajes son inmutables y no pueden editarse ni eliminarse';
  end if;

  if v_actor is null or not public.is_active_user() then
    raise exception 'Tu cuenta debe estar activa para enviar mensajes';
  end if;

  select * into v_conv
  from public.conversations c
  where c.id = new.conversation_id;

  if not found then
    raise exception 'Conversacion no encontrada';
  end if;

  if v_actor = v_conv.owner_id then
    v_expected_sender := 'owner';
  elsif v_actor = v_conv.tenant_id then
    v_expected_sender := 'tenant';
  else
    raise exception 'No eres participante de esta conversacion';
  end if;

  if new.sender_id is not null and new.sender_id is distinct from v_actor then
    raise exception 'No puedes falsificar sender_id en un mensaje';
  end if;

  if new.sender is not null and new.sender is distinct from v_expected_sender then
    raise exception 'El remitente del mensaje no coincide con tu rol en la conversacion';
  end if;

  if new.text is null or length(trim(new.text)) < 1 or length(trim(new.text)) > 2000 then
    raise exception 'El contenido del mensaje debe tener entre 1 y 2000 caracteres';
  end if;

  new.sender_id := v_actor;
  new.sender := v_expected_sender;
  new.created_at := now();
  return new;
end;
$$;

revoke all on function public.protect_messages() from public, anon, authenticated;

drop trigger if exists trg_protect_messages on public.messages;
create trigger trg_protect_messages
  before insert or update or delete on public.messages
  for each row execute function public.protect_messages();

-- ============================================================================
-- 4. EXPENSES: REEMPLAZAR FOR ALL, BLOQUEAR PROPIETARIOS SUSPENDIDOS Y AMOUNT > 0
-- ============================================================================

drop policy if exists "expenses owner" on public.expenses;
drop policy if exists "expenses owner or admin select" on public.expenses;
drop policy if exists "expenses active owner insert" on public.expenses;
drop policy if exists "expenses active owner update" on public.expenses;
drop policy if exists "expenses active owner delete" on public.expenses;

create policy "expenses owner or admin select"
  on public.expenses
  for select
  to authenticated
  using (
    public.is_active_admin()
    or exists (
      select 1
      from public.properties p
      where p.id = property_id
        and p.owner_id = auth.uid()
    )
  );

create policy "expenses active owner insert"
  on public.expenses
  for insert
  to authenticated
  with check (
    public.is_active_user()
    and amount is not null
    and amount > 0
    and exists (
      select 1
      from public.properties p
      where p.id = property_id
        and p.owner_id = auth.uid()
    )
  );

create policy "expenses active owner update"
  on public.expenses
  for update
  to authenticated
  using (
    public.is_active_user()
    and exists (
      select 1
      from public.properties p
      where p.id = property_id
        and p.owner_id = auth.uid()
    )
  )
  with check (
    public.is_active_user()
    and amount is not null
    and amount > 0
    and exists (
      select 1
      from public.properties p
      where p.id = property_id
        and p.owner_id = auth.uid()
    )
  );

create policy "expenses active owner delete"
  on public.expenses
  for delete
  to authenticated
  using (
    public.is_active_user()
    and exists (
      select 1
      from public.properties p
      where p.id = property_id
        and p.owner_id = auth.uid()
    )
  );

create or replace function public.protect_expenses()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_prop_owner uuid;
begin
  if current_setting('role', true) = 'service_role' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if v_actor is null or not public.is_active_user() then
    raise exception 'Tu cuenta se encuentra suspendida y no puede modificar gastos';
  end if;

  if tg_op = 'DELETE' then
    select p.owner_id into v_prop_owner
    from public.properties p
    where p.id = old.property_id;

    if v_prop_owner is distinct from v_actor then
      raise exception 'Solo el propietario activo del inmueble puede eliminar gastos';
    end if;
    return old;
  end if;

  if new.amount is null or new.amount <= 0 then
    raise exception 'El monto del gasto debe ser mayor a cero';
  end if;

  select p.owner_id into v_prop_owner
  from public.properties p
  where p.id = new.property_id;

  if v_prop_owner is distinct from v_actor then
    raise exception 'Solo el propietario activo del inmueble puede registrar o editar gastos';
  end if;

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.created_at is distinct from old.created_at then
      raise exception 'Los metadatos de creacion del gasto son inmutables';
    end if;
  else
    new.created_at := now();
  end if;

  return new;
end;
$$;

revoke all on function public.protect_expenses() from public, anon, authenticated;

drop trigger if exists trg_protect_expenses on public.expenses;
create trigger trg_protect_expenses
  before insert or update or delete on public.expenses
  for each row execute function public.protect_expenses();

-- Restriccion CHECK (amount > 0) segura con datos historicos:
-- Si existen filas historicas con amount <= 0 o NULL, se crea como NOT VALID
-- para exigir amount > 0 en todas las escrituras futuras sin borrar ni fallar.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'chk_expenses_amount_positive'
      and conrelid = 'public.expenses'::regclass
  ) then
    if exists (select 1 from public.expenses where amount is null or amount <= 0) then
      alter table public.expenses
        add constraint chk_expenses_amount_positive
        check (amount is not null and amount > 0) not valid;
      raise notice 'chk_expenses_amount_positive creada como NOT VALID por registros historicos con amount <= 0 o NULL';
    else
      alter table public.expenses
        add constraint chk_expenses_amount_positive
        check (amount is not null and amount > 0);
    end if;
  end if;
end $$;

-- ============================================================================
-- 5. REPORTS: REEMPLAZAR FOR ALL Y BLOQUEAR ADMINISTRADORES SUSPENDIDOS
-- ============================================================================

drop policy if exists "reports all auth" on public.reports;
drop policy if exists "reports reporter read" on public.reports;
drop policy if exists "reports reporter insert" on public.reports;
drop policy if exists "reports admin all" on public.reports;
drop policy if exists "reports authorized select" on public.reports;
drop policy if exists "reports active user insert" on public.reports;
drop policy if exists "reports active admin update" on public.reports;

revoke delete on public.reports from anon, authenticated;

create policy "reports authorized select"
  on public.reports
  for select
  to authenticated
  using (
    public.is_active_admin()
    or reporter_id = auth.uid()
    or (
      target_type = 'property'
      and target_id is not null
      and exists (
        select 1
        from public.properties p
        where p.id = target_id
          and p.owner_id = auth.uid()
      )
    )
  );

create policy "reports active user insert"
  on public.reports
  for insert
  to authenticated
  with check (
    public.is_active_user()
    and reporter_id = auth.uid()
    and coalesce(status, 'pendiente') = 'pendiente'
    and response is null
    and reviewed_by is null
  );

create policy "reports active admin update"
  on public.reports
  for update
  to authenticated
  using (public.is_active_admin())
  with check (public.is_active_admin());

create or replace function public.protect_reports()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
begin
  if current_setting('role', true) = 'service_role' then
    if tg_op = 'UPDATE' then
      new.updated_at := now();
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    raise exception 'Los reportes no pueden eliminarse directamente';
  end if;

  if v_actor is null then
    raise exception 'Se requiere autenticacion para operar sobre reportes';
  end if;

  if tg_op = 'INSERT' then
    if not public.is_active_user() then
      raise exception 'Tu cuenta se encuentra suspendida y no puede crear reportes';
    end if;

    if new.reporter_id is distinct from v_actor then
      raise exception 'Solo puedes crear reportes a tu propio nombre';
    end if;

    new.status := 'pendiente';
    new.response := null;
    new.reviewed_by := null;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE: reservado exclusivamente a administradores activos
  if not public.is_active_admin() then
    raise exception 'Solo un administrador activo puede actualizar reportes';
  end if;

  if new.id is distinct from old.id
     or new.reporter_id is distinct from old.reporter_id
     or new.target_id is distinct from old.target_id
     or new.target_type is distinct from old.target_type
     or new.reason is distinct from old.reason
     or new.description is distinct from old.description
     or new.evidence_url is distinct from old.evidence_url
     or new.created_at is distinct from old.created_at then
    raise exception 'Los datos originales del reporte son inmutables';
  end if;

  if new.status is null
     or new.status not in ('pendiente', 'en_revision', 'respondido', 'resuelto', 'desestimado') then
    raise exception 'Estado de reporte invalido: %', coalesce(new.status, 'NULL');
  end if;

  -- El revisor registrado siempre es el administrador autenticado que
  -- realiza esta actualizacion; no aceptar un reviewed_by arbitrario del cliente.
  new.reviewed_by := v_actor;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.protect_reports() from public, anon, authenticated;

drop trigger if exists trg_protect_reports on public.reports;
create trigger trg_protect_reports
  before insert or update or delete on public.reports
  for each row execute function public.protect_reports();

-- ============================================================================
-- 6. OWNER_VERIFICATIONS: REEMPLAZAR FOR ALL, BLOQUEAR DELETE Y PROTEGER REENVIO
-- ============================================================================

drop policy if exists "owner_verifications self" on public.owner_verifications;
drop policy if exists "owner_verifications admin all" on public.owner_verifications;
drop policy if exists "owner_verifications self or admin select" on public.owner_verifications;
drop policy if exists "owner_verifications owner or admin insert" on public.owner_verifications;
drop policy if exists "owner_verifications owner or admin update" on public.owner_verifications;

revoke delete on public.owner_verifications from anon, authenticated;

create policy "owner_verifications self or admin select"
  on public.owner_verifications
  for select
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_active_admin()
  );

create policy "owner_verifications owner or admin insert"
  on public.owner_verifications
  for insert
  to authenticated
  with check (
    public.is_active_admin()
    or (
      user_id = auth.uid()
      and public.is_active_user()
      and exists (
        select 1
        from public.profiles p
        where p.id = auth.uid()
          and p.role::text = 'owner'
          and p.suspended_at is null
      )
    )
  );

create policy "owner_verifications owner or admin update"
  on public.owner_verifications
  for update
  to authenticated
  using (
    public.is_active_admin()
    or (
      user_id = auth.uid()
      and public.is_active_user()
      and exists (
        select 1
        from public.profiles p
        where p.id = auth.uid()
          and p.role::text = 'owner'
          and p.suspended_at is null
      )
    )
  )
  with check (
    public.is_active_admin()
    or (
      user_id = auth.uid()
      and public.is_active_user()
      and exists (
        select 1
        from public.profiles p
        where p.id = auth.uid()
          and p.role::text = 'owner'
          and p.suspended_at is null
      )
    )
  );

create or replace function public.protect_owner_verification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_actor_role text;
  v_actor_suspended timestamptz;
  v_doc_regex constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(pdf|jpg|jpeg|png|webp)$';
begin
  if current_setting('role', true) = 'service_role' or public.is_active_admin() then
    new.updated_at := now();
    return new;
  end if;

  if v_actor is null then
    raise exception 'Se requiere autenticacion para gestionar verificacion de identidad';
  end if;

  select p.role::text, p.suspended_at
    into v_actor_role, v_actor_suspended
  from public.profiles p
  where p.id = v_actor;

  if v_actor_suspended is not null then
    raise exception 'Tu cuenta se encuentra suspendida y no puede enviar verificaciones';
  end if;

  if v_actor_role is distinct from 'owner' then
    raise exception 'Solo propietarios activos pueden registrar verificaciones de identidad';
  end if;

  if new.user_id is distinct from v_actor then
    raise exception 'Solo puedes gestionar tu propio registro de verificacion';
  end if;

  -- Validar formato y existencia real del documento en el bucket privado identity-documents
  if new.identity_doc_url is null
     or not (new.identity_doc_url ~* v_doc_regex)
     or split_part(new.identity_doc_url, '/', 1) <> v_actor::text then
    raise exception 'Ruta de documento de identidad invalida';
  end if;

  if not exists (
    select 1
    from storage.objects o
    where o.bucket_id = 'identity-documents'
      and o.name = new.identity_doc_url
  ) then
    raise exception 'El documento de identidad indicado no existe en el bucket identity-documents';
  end if;

  if tg_op = 'INSERT' then
    new.email_verified := false;
    new.phone_verified := false;
    new.status := 'pendiente';
    new.notes := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE por propietario
  if old.status = 'verificado' then
    raise exception 'Tu verificacion ya fue aprobada y no puede modificarse directamente';
  end if;

  if new.notes is distinct from old.notes
     or new.reviewed_by is distinct from old.reviewed_by
     or new.reviewed_at is distinct from old.reviewed_at then
    raise exception 'Solo un administrador activo puede registrar notas o revisiones de verificacion';
  end if;

  if new.email_verified is distinct from old.email_verified
     or new.phone_verified is distinct from old.phone_verified then
    raise exception 'Solo un administrador activo puede modificar el estado de verificacion de correo o telefono';
  end if;

  if new.identity_doc_url is distinct from old.identity_doc_url then
    -- Reenvio legitimo: reinicia la revision anterior para que no sobrevivan
    -- notas ni datos del revisor correspondientes al documento reemplazado.
    new.status := 'pendiente';
    new.email_verified := old.email_verified;
    new.phone_verified := old.phone_verified;
    new.notes := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.updated_at := now();
    return new;
  end if;

  if new.status is distinct from old.status then
    raise exception 'Solo un administrador activo puede aprobar o cambiar el estado de verificacion';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.protect_owner_verification() from public, anon, authenticated;

drop trigger if exists trg_protect_owner_verification on public.owner_verifications;
create trigger trg_protect_owner_verification
  before insert or update on public.owner_verifications
  for each row execute function public.protect_owner_verification();

create or replace function public.prevent_owner_verification_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_setting('role', true) = 'service_role' then
    return old;
  end if;

  raise exception 'Los registros de verificacion de propietario no pueden eliminarse directamente';
end;
$$;

revoke all on function public.prevent_owner_verification_delete() from public, anon, authenticated;

drop trigger if exists trg_prevent_owner_verification_delete on public.owner_verifications;
create trigger trg_prevent_owner_verification_delete
  before delete on public.owner_verifications
  for each row execute function public.prevent_owner_verification_delete();

-- ============================================================================
-- 7. RENTAL_REQUESTS: INDICE UNICO PARCIAL CONDICIONAL PARA SOLICITUDES ACTIVAS
-- ============================================================================
-- Estados activos definidos por la maquina de estados de 0007/0011 y /api/requests:
-- ('pending', 'first_accepted', 'docs_submitted', 'returned', 'accepted').
-- Se crea unicamente si no existen duplicados historicos (nunca borra datos).

do $$
declare
  v_dup_groups integer;
begin
  select count(*)
    into v_dup_groups
  from (
    select property_id, tenant_id
    from public.rental_requests
    where status in ('pending', 'first_accepted', 'docs_submitted', 'returned', 'accepted')
    group by property_id, tenant_id
    having count(*) > 1
  ) d;

  if v_dup_groups = 0 then
    execute $idx$
      create unique index if not exists idx_rental_requests_active_unique
        on public.rental_requests(property_id, tenant_id)
        where status in ('pending', 'first_accepted', 'docs_submitted', 'returned', 'accepted')
    $idx$;
  else
    raise notice 'idx_rental_requests_active_unique omitido: existen % grupos duplicados activos en rental_requests (revisar prechecks antes de crear el indice)', v_dup_groups;
  end if;
end $$;

-- ============================================================================
-- 8. PRIVILEGIOS: REVOCAR EXECUTE PUBLICO EN TODAS LAS FUNCIONES TRIGGER
-- ============================================================================
-- Los resultados de verificacion de Supabase mostraron EXECUTE heredado de
-- PUBLIC para protect_profile_insert(), protect_profile_sensitive_fields(),
-- protect_payments() y protect_owner_verification(). Las funciones que
-- RETURNS trigger no deben exponerse como RPC. PostgreSQL verifica EXECUTE al
-- crear el trigger; el usuario que modifica la fila no necesita EXECUTE directo
-- sobre la funcion para que el trigger existente se dispare.
-- Esta revocacion cubre tambien las funciones trigger heredadas de 0004/0007/0011
-- y las funciones creadas en esta migracion. No revoca helpers normales usados
-- por politicas RLS ni accept_request_and_create_contract().

do $$
declare
  v_fn record;
begin
  for v_fn in
    select
      n.nspname as schema_name,
      p.proname as function_name,
      pg_get_function_identity_arguments(p.oid) as identity_arguments
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prorettype = 'trigger'::regtype
  loop
    execute format(
      'revoke all on function %I.%I(%s) from public, anon, authenticated, service_role',
      v_fn.schema_name,
      v_fn.function_name,
      v_fn.identity_arguments
    );
  end loop;
end $$;
