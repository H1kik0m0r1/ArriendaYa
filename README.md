# ArriendaYa

Plataforma web integral de arrendamiento de inmuebles en Colombia para **inquilinos**, **propietarios** y **administradores**, construida con Next.js App Router, TypeScript y Supabase.

## Stack tecnológico

- **Framework:** Next.js 16 (App Router + `src/proxy.ts`) + React 19 + TypeScript (`strict`)
- **Estilos y UI:** Tailwind CSS 4, sistema de temas (`light`, `dark`, `system`), modo de alto contraste y tamaño de texto accesible
- **Formularios y estado:** React Hook Form + Zod + TanStack React Query
- **Visualización y utilidades:** Recharts, React Big Calendar (`date-fns`), Leaflet (`react-leaflet`), `jspdf`, `react-signature-canvas`, Lucide React
- **Backend y seguridad:** Supabase (Auth, PostgreSQL + PostGIS, RLS, triggers, Storage privado y Realtime)

---

## Funcionalidades principales

- **Catálogo e inmuebles (`/`, `/properties`, `/properties/[id]`, `/owner/properties`):**
  - Búsqueda y filtrado por ciudad, tipo, rango de precio, parqueadero y cercanía a lugares de interés.
  - Creación en borrador, validación mínima de **4 fotografías** para publicación (en UI, API y trigger PostgreSQL), información detallada de administración incluida o separada, parqueadero (cantidad y tipo) y cercanías.
- **Solicitudes de arriendo en dos etapas (`/tenant/requests`, `/owner/requests`):**
  - **Filtro 1:** postulación del inquilino con perfil laboral, codeudor, duración deseada, observaciones y firma manuscrita almacenada en bucket privado (`request-documents`).
  - **Filtro 2:** carga privada de documentos, posibilidad de devolución para correcciones (`returned`), decisión final (`accepted` / `rejected`) y control de plazos de **120 horas** (5 días calendario en zona horaria `America/Bogota`) con recordatorios **24 horas** antes del vencimiento.
- **Contratos, firma y pagos (`/contracts/[id]`, `/owner/contracts`, `/tenant/contracts`, `finances`):**
  - Generación de contrato desde solicitudes aceptadas, firma digital en bucket privado (`signatures`), transición protegida `pending_signatures -> active`, cierre automático de solicitudes competidoras (`property_rented`) y seguimiento de pagos.
- **Visitas, calendario y mensajería (`/owner/calendar`, `/tenant/calendar`, `messages`, `/notifications`):**
  - Agendamiento y gestión de visitas, eventos de calendario, chat entre participantes y notificaciones en tiempo real.
- **Panel administrativo (`/admin`):**
  - Resumen operativo (`/admin`), gestión y suspensión de usuarios (`/admin/users`), invitaciones a propietarios (`owner_invitations`), moderación no destructiva de inmuebles (`/admin/properties`), reportes (`/admin/reports`), matriz de permisos (`/admin/permissions`) y bitácora inmutable de auditoría (`/admin/audit`).

---

## Arquitectura del proyecto

```text
src/
├── app/                   # Rutas App Router (públicas, /tenant, /owner, /admin y /api)
├── components/            # Componentes UI base, accesibilidad, mapas, formularios y vistas
├── lib/                   # Clientes Supabase, guards de sesión/rol, auditoría, fechas (America/Bogota), Storage y Zod
├── modules/               # Lógica de dominio por módulo:
│   ├── admin/
│   ├── analytics/
│   ├── auth/
│   ├── contracts/
│   ├── messaging/
│   ├── notifications/
│   ├── payments/
│   ├── properties/
│   ├── rental-requests/
│   ├── reports/
│   ├── shared/
│   └── visits/
├── proxy.ts               # Protección de rutas por sesión, suspensión y rol
scripts/
└── bootstrap-users.ts     # Script CLI idempotente para inicializar cuentas admin y owner autorizadas
supabase/
└── migrations/            # Migraciones SQL ordenadas (0001 a 0010)
```

---

## Configuración e inicio rápido

### 1. Instalar dependencias

```bash
npm install
```

### 2. Variables de entorno

Copia `.env.example` como plantilla hacia `.env.local` (archivo ignorado por Git en `.gitignore`):

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key

# Solo servidor / CLI (NUNCA usar prefijo NEXT_PUBLIC_)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=

# Cron programado de vencimientos (/api/cron/deadlines)
CRON_SECRET=

# Modo demo local (mantener en false cuando Supabase está configurado)
NEXT_PUBLIC_DEMO_MODE=false
```

> **Modo demo local:** Si deseas probar la interfaz sin Supabase configurado, deja vacías las credenciales de Supabase y define `NEXT_PUBLIC_DEMO_MODE=true` en `.env.local` (almacena datos localmente en el navegador; nunca se activa si Supabase está configurado).

### 3. Migraciones SQL en Supabase

Ejecuta las migraciones en el **SQL Editor de Supabase** en orden estricto:

1. `supabase/migrations/0001_init.sql` — Esquema inicial, buckets, triggers base y funciones PostGIS.
2. `supabase/migrations/0002_security.sql` — `owner_invitations`, `request_notes` y endurecimiento inicial de `handle_new_user()`.
3. `supabase/migrations/0003_rls_complete.sql` — Políticas RLS completas por tabla y relación.
4. `supabase/migrations/0004_security_hardening.sql` — Rol `admin`, helpers `SECURITY DEFINER` (`is_admin()`, `is_owner()`, etc.), máquina de estados de solicitudes, protección de contratos y Storage privado.
5. `supabase/migrations/0005_properties_participant_read.sql` — Lectura controlada de inmuebles para participantes vinculados.
6. `supabase/migrations/0006_admin_panel.sql` — Suspensión de cuentas, protección del último administrador activo, moderación de inmuebles, verificaciones de propietarios y bitácora inmutable (`activity_log`).
7. `supabase/migrations/0007_phase7_ux_and_requests.sql` — Firma inicial y documentos de solicitud, plazos de 120 h / recordatorios 24 h (`process_request_deadlines()`), mínimo de 4 fotografías, reseñas verificadas y RLS refinado.
8. `supabase/migrations/0008_property_characteristics.sql` — Campos de administración, parqueadero y cercanía a lugares de interés.
9. `supabase/migrations/0009_bootstrap_role_procedure.sql` — Procedimiento controlado inicial de asignación de roles (`service_role`).
10. `supabase/migrations/0010_bootstrap_controlled_lock.sql` — Sellado único inmutable (`bootstrap_state`), bloqueo de administradores suspendidos en `is_admin()`, reemplazo único controlado del admin de pruebas y reconciliación idempotente.

---

## Inicialización segura de cuentas (`admin` y `owner`)

El registro público (`/register`) solo asigna rol `tenant` o `owner` (si existe invitación vigente en `public.owner_invitations`) y ningún usuario autenticado puede escalar su propio rol.

Para inicializar la cuenta administradora inicial y las cuentas de propietarios autorizadas desde servidor/CLI sin depender del registro público:

1. Asegúrate de haber aplicado hasta `supabase/migrations/0010_bootstrap_controlled_lock.sql`.
2. Define temporalmente en `.env.local` (o en la sesión actual de terminal, sin versionar valores reales):
   ```env
   SUPABASE_URL=https://your-project.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=tu_service_role_key
   BOOTSTRAP_ADMIN_EMAIL=admin@ejemplo.com
   BOOTSTRAP_OWNER_EMAILS=propietario1@ejemplo.com,propietario2@ejemplo.com
   BOOTSTRAP_ADMIN_PASSWORD=
   BOOTSTRAP_OWNER_PASSWORD=
   # Opcional solo para reemplazo único de cuenta de pruebas previa:
   BOOTSTRAP_REPLACE_ADMIN_EMAIL=
   ```
3. Ejecuta primero en modo lectura y luego la ejecución real:
   ```bash
   npm run bootstrap:users -- --dry-run
   npm run bootstrap:users
   ```
   Opcionalmente, usa `--send-reset-links` junto con `BOOTSTRAP_RESET_REDIRECT_URL` para enviar correos de cambio personal de contraseña tras verificar las cuentas.
4. Al finalizar, retira `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_OWNER_PASSWORD` y `BOOTSTRAP_REPLACE_ADMIN_EMAIL` de `.env.local`.

---

## Cron de plazos y vencimientos (`/api/cron/deadlines`)

- En base de datos, `public.process_request_deadlines()` solo es ejecutable por `service_role` o `pg_cron`.
- Si `pg_cron` no está activo en tu plan de Supabase, programa un disparador HTTP externo (cada 15–60 minutos) hacia `POST /api/cron/deadlines` (o `GET` autenticado) configurando `CRON_SECRET` en el servidor y enviando `Authorization: Bearer <CRON_SECRET>` o el encabezado `x-cron-secret: <CRON_SECRET>`.

---

## Scripts disponibles y validaciones

```bash
npm run dev                  # Servidor de desarrollo (http://localhost:3000)
npm run lint                 # Verificación ESLint
npx tsc --noEmit             # Verificación de tipos TypeScript
npm run build -- --webpack   # Compilación de producción con Webpack
npm run start                # Servidor de producción
npm run bootstrap:users      # Inicialización controlada de cuentas admin/owner
```

---

## Seguridad y buenas prácticas

- Mantén `.env.local` y cualquier credencial (`SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `BOOTSTRAP_*_PASSWORD`) fuera del control de versiones.
- No modifiques las migraciones ya aplicadas (`0001`–`0006`); cualquier evolución de esquema debe realizarse mediante nuevas migraciones aditivas.
- Las rutas `/admin`, `/owner` y `/tenant` aplican defensa en profundidad en `src/proxy.ts`, guards de servidor (`requirePageRole`, `requireApiAuth`), políticas RLS y triggers PostgreSQL.
