-- Fase 7 / 0009: Procedimiento administrativo controlado para inicializacion (bootstrap) de roles
-- Migracion estrictamente aditiva e idempotente (no modifica 0001..0006).
-- No desactiva triggers ni politicas RLS; delega en protect_profile_sensitive_fields().

create or replace function public.bootstrap_assign_profile_role(
  p_user_id uuid,
  p_role public.user_role,
  p_accepted_terms boolean default true
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_next_accepted boolean;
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

  -- Proteccion explicita para no degradar un administrador existente mediante bootstrap
  if v_profile.role = 'admin' and p_role <> 'admin' then
    raise exception 'No esta permitido degradar una cuenta administradora mediante el script de inicializacion';
  end if;

  v_next_accepted := coalesce(v_profile.accepted_terms, false) or coalesce(p_accepted_terms, false);

  if v_profile.role = p_role and v_profile.accepted_terms = v_next_accepted then
    return 'unchanged';
  end if;

  -- Impedir promover un segundo administrador por bootstrap cuando ya existe uno activo
  if p_role = 'admin' and v_profile.role <> 'admin' then
    if exists (
      select 1
      from public.profiles p
      where p.id <> p_user_id
        and p.role = 'admin'
        and p.suspended_at is null
    ) then
      raise exception 'Ya existe un administrador activo inicializado; utiliza el panel administrativo para gestionar otros administradores';
    end if;
  end if;

  -- La actualizacion pasa normalmente por trg_protect_profile_sensitive_fields (0006)
  update public.profiles
  set role = p_role,
      accepted_terms = v_next_accepted
  where id = p_user_id;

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
    null,
    'system.bootstrap_role_assigned',
    'profiles',
    'user',
    p_user_id::text,
    'success',
    jsonb_build_object(
      'previous_role', v_profile.role::text,
      'assigned_role', p_role::text,
      'bootstrap', true
    )
  );

  return 'updated';
end;
$$;

revoke all on function public.bootstrap_assign_profile_role(uuid, public.user_role, boolean)
  from public, anon, authenticated;

grant execute on function public.bootstrap_assign_profile_role(uuid, public.user_role, boolean)
  to service_role;
