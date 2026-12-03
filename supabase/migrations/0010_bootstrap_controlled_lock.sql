-- Fase 7 / 0010: Sellado controlado de bootstrap y reemplazo unico del administrador de pruebas
-- Migracion estrictamente aditiva e idempotente (no modifica 0001..0006 ni elimina datos).
-- Mantiene activos RLS, triggers de 0006 y la proteccion del ultimo administrador activo.

-- ============================================================================
-- 1. TABLA DE SELLADO UNICO (public.bootstrap_state)
-- ============================================================================

create table if not exists public.bootstrap_state (
  lock_key text primary key,
  admin_user_id uuid not null references public.profiles(id) on delete restrict,
  replaced_admin_id uuid references public.profiles(id) on delete restrict,
  sealed_reason text not null default 'initial_admin_bootstrap',
  sealed_at timestamptz not null default now()
);

alter table public.bootstrap_state enable row level security;

revoke all on table public.bootstrap_state from public, anon, authenticated;
grant select on table public.bootstrap_state to service_role;

create or replace function public.prevent_bootstrap_state_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'La tabla bootstrap_state es inmutable y no permite modificaciones ni eliminaciones posteriores';
end;
$$;

revoke all on function public.prevent_bootstrap_state_mutation() from public, anon, authenticated;

drop trigger if exists trg_prevent_bootstrap_state_mutation on public.bootstrap_state;
create trigger trg_prevent_bootstrap_state_mutation
  before update or delete on public.bootstrap_state
  for each row execute function public.prevent_bootstrap_state_mutation();

-- ============================================================================
-- 2. ENDURECER public.is_admin() PARA EXCLUIR ADMINISTRADORES SUSPENDIDOS
-- ============================================================================

create or replace function public.is_admin()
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
      and p.role::text = 'admin'
      and p.suspended_at is null
  );
$$;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

-- ============================================================================
-- 3. PROCEDIMIENTO CONTROLADO DE BOOTSTRAP CON REEMPLAZO UNICO Y SELLADO
-- ============================================================================

-- Eliminar sobrecarga previa de 0009 para evitar ambiguedades o firmas obsoletas
drop function if exists public.bootstrap_assign_profile_role(uuid, public.user_role, boolean);

create or replace function public.bootstrap_assign_profile_role(
  p_user_id uuid,
  p_role public.user_role,
  p_accepted_terms boolean default true,
  p_replace_admin_email text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_old_admin public.profiles%rowtype;
  v_next_accepted boolean;
  v_is_sealed boolean := false;
  v_sealed_admin_id uuid := null;
  v_sealed_replaced_id uuid := null;
  v_replace_email text := lower(trim(coalesce(p_replace_admin_email, '')));
  v_replaced_admin_id uuid := null;
  v_suspend_reason text := 'Cuenta administrativa de pruebas suspendida tras inicializacion oficial';
begin
  -- Exigir ejecucion exclusiva con service_role desde entorno servidor/CLI
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception 'Operacion permitida unicamente mediante service_role en el servidor';
  end if;

  if p_user_id is null then
    raise exception 'El identificador del usuario es obligatorio';
  end if;

  if p_role not in ('admin', 'owner') then
    raise exception 'El procedimiento de bootstrap solo admite asignar los roles admin u owner';
  end if;

  select *
  into v_profile
  from public.profiles
  where id = p_user_id
  for update;

  if not found then
    raise exception 'No existe perfil en public.profiles para el usuario %. Verifica el trigger handle_new_user()', p_user_id;
  end if;

  if v_profile.suspended_at is not null then
    raise exception 'No se puede inicializar o cambiar el rol de una cuenta suspendida (%)', p_user_id;
  end if;

  -- Nunca degradar un administrador existente mediante bootstrap
  if v_profile.role = 'admin' and p_role <> 'admin' then
    raise exception 'No esta permitido degradar una cuenta administradora mediante el script de inicializacion';
  end if;

  v_next_accepted := coalesce(v_profile.accepted_terms, false) or coalesce(p_accepted_terms, false);

  -- Idempotencia para cuentas que ya tienen su rol final y terminos aceptados.
  -- Si la cuenta es la administradora inicial sellada, devuelve tambien el replaced_admin_id
  -- almacenado en bootstrap_state para permitir reconciliar un fallo previo en Auth.
  if v_profile.role = p_role and v_profile.accepted_terms = v_next_accepted then
    select bs.admin_user_id, bs.replaced_admin_id
    into v_sealed_admin_id, v_sealed_replaced_id
    from public.bootstrap_state bs
    where bs.lock_key = 'initial_admin';

    v_is_sealed := found;

    if p_role = 'admin' and v_is_sealed and v_sealed_admin_id = p_user_id then
      v_replaced_admin_id := v_sealed_replaced_id;
    else
      v_replaced_admin_id := null;
    end if;

    return jsonb_build_object(
      'status', 'unchanged',
      'replaced_admin_id', v_replaced_admin_id,
      'sealed', v_is_sealed
    );
  end if;

  if p_role = 'admin' and v_profile.role <> 'admin' then
    -- Bloquear cualquier promocion a admin si el sellado ya fue registrado
    if exists (
      select 1
      from public.bootstrap_state bs
      where bs.lock_key = 'initial_admin'
    ) then
      raise exception 'La inicializacion del administrador ya fue sellada; no se permiten administradores adicionales mediante bootstrap';
    end if;

    -- Serializar la verificacion del administrador previo
    perform 1
    from public.profiles p
    where p.role = 'admin'
      and p.suspended_at is null
    for update;

    if exists (
      select 1
      from public.profiles p
      where p.id <> p_user_id
        and p.role = 'admin'
        and p.suspended_at is null
    ) then
      if v_replace_email = '' then
        raise exception 'Ya existe un administrador activo; se requiere coincidencia explicita con la cuenta de pruebas autorizada para reemplazarla durante la inicializacion';
      end if;

      -- Solo se autoriza reemplazar la cuenta de pruebas especifica de staging
      if v_replace_email <> 'arriendaya.stg51.admin@example.com' then
        raise exception 'La cuenta indicada para reemplazo no corresponde a la cuenta administrativa de pruebas autorizada';
      end if;

      select *
      into v_old_admin
      from public.profiles p
      where p.id <> p_user_id
        and p.role = 'admin'
        and p.suspended_at is null
        and lower(trim(p.email)) = v_replace_email
      for update;

      if not found then
        raise exception 'No se encontro la cuenta administrativa de pruebas activa % para su reemplazo controlado', v_replace_email;
      end if;

      if exists (
        select 1
        from public.profiles p
        where p.role = 'admin'
          and p.suspended_at is null
          and p.id not in (p_user_id, v_old_admin.id)
      ) then
        raise exception 'Existen otros administradores activos no autorizados; abortando reemplazo de bootstrap por seguridad';
      end if;
    end if;

    -- 1. Promover primero a la administradora autorizada (pasa por trg_protect_profile_sensitive_fields)
    update public.profiles
    set role = 'admin',
        accepted_terms = v_next_accepted
    where id = p_user_id;

    -- 2. Suspender despues al administrador de pruebas previo dentro de la misma transaccion
    if v_old_admin.id is not null then
      update public.profiles
      set suspended_at = now(),
          suspended_reason = v_suspend_reason,
          suspended_by = p_user_id
      where id = v_old_admin.id;

      v_replaced_admin_id := v_old_admin.id;

      insert into public.activity_log (
        user_id,
        action,
        entity,
        target_type,
        target_id,
        result,
        details
      )
      values (
        p_user_id,
        'system.bootstrap_test_admin_suspended',
        'profiles',
        'user',
        v_old_admin.id::text,
        'success',
        jsonb_build_object(
          'replaced_by_admin_id', p_user_id::text,
          'reason', v_suspend_reason,
          'bootstrap', true
        )
      );
    end if;

    -- 3. Sellar bootstrap_state permanentemente (protegido por trg_prevent_bootstrap_state_mutation)
    insert into public.bootstrap_state (
      lock_key,
      admin_user_id,
      replaced_admin_id,
      sealed_reason
    )
    values (
      'initial_admin',
      p_user_id,
      v_replaced_admin_id,
      case
        when v_replaced_admin_id is not null then 'initial_admin_replaced_staging_test_admin'
        else 'initial_admin_bootstrap'
      end
    );

    v_is_sealed := true;
  else
    -- Asignacion de rol owner (o actualizacion de accepted_terms cuando ya es admin)
    update public.profiles
    set role = p_role,
        accepted_terms = v_next_accepted
    where id = p_user_id;
  end if;

  insert into public.activity_log (
    user_id,
    action,
    entity,
    target_type,
    target_id,
    result,
    details
  )
  values (
    case when p_role = 'admin' then p_user_id else null end,
    'system.bootstrap_role_assigned',
    'profiles',
    'user',
    p_user_id::text,
    'success',
    jsonb_build_object(
      'previous_role', v_profile.role::text,
      'assigned_role', p_role::text,
      'replaced_admin_id', v_replaced_admin_id,
      'sealed', v_is_sealed,
      'bootstrap', true
    )
  );

  return jsonb_build_object(
    'status', 'updated',
    'replaced_admin_id', v_replaced_admin_id,
    'sealed', v_is_sealed
  );
end;
$$;

revoke all on function public.bootstrap_assign_profile_role(uuid, public.user_role, boolean, text)
  from public, anon, authenticated;

grant execute on function public.bootstrap_assign_profile_role(uuid, public.user_role, boolean, text)
  to service_role;
