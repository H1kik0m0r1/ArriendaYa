# ArriendaYa

Plataforma web integral de gestión y arrendamiento de inmuebles en Colombia para **inquilinos**, **propietarios** y **administradores**, diseñada con defensa en profundidad, integridad transaccional y manejo consistente de fechas en zona horaria `America/Bogota`.

---

## 1. Descripción general

### Qué problema resuelve
Centraliza el ciclo completo de arriendo de vivienda y espacios recreativos —desde la publicación verificada de inmuebles hasta el estudio documental en dos filtros, la firma digital de contratos, el control de pagos con comprobantes, el seguimiento financiero y la moderación administrativa— evitando procesos informales, pérdida de evidencia y modificaciones no autorizadas.

### Perfiles de usuario y permisos

| Perfil | Acceso principal | Capacidades clave |
|---|---|---|
| **Visitante anónimo** | `/`, `/properties`, `/properties/[id]`, `/login`, `/register` | Explora catálogo publicado, filtros, mapa interactivo y detalle de inmuebles. |
| **Inquilino (`tenant`)** | `/tenant/*`, `/contracts/[id]`, `/notifications`, `/profile` | Guarda favoritos y listas personalizadas, agenda/cancela visitas, envía solicitudes de arriendo (2 filtros) y documentos privados, firma contratos, reporta pagos con comprobante, reporta inmuebles, chatea con propietarios vinculados y publica reseñas verificadas. |
| **Propietario (`owner`)** | `/owner/*`, `/contracts/[id]`, `/notifications`, `/profile` | Publica y gestiona inmuebles (mínimo 4 fotos, bloqueo contractual cuando existe contrato vigente), evalúa solicitudes (`first_accept`, `second_return`, `second_accept`, revisión documental), define términos y firma contratos, gestiona cobros/confirmación de pagos y gastos, confirma/reprograma visitas y solicita verificación de identidad. |
| **Administrador (`admin`)** | `/admin/*`, `/notifications`, `/profile` | Consulta métricas globales (`/admin`), gestiona usuarios y suspensiones (`/admin/users`), administra invitaciones de propietarios (`owner_invitations`) con expiración configurable, revisa verificaciones de propietarios, modera inmuebles sin eliminación destructiva (`/admin/properties`), resuelve reportes (`/admin/reports`), revisa matriz de permisos (`/admin/permissions`) y exporta la bitácora inmutable de auditoría (`/admin/audit`). |

---

## 2. Tecnologías y arquitectura

### Stack real del repositorio
- **Framework y runtime:** Next.js `16.4.6` (App Router + `src/proxy.ts`), React `19.3.0`, TypeScript `strict`.
- **Estilos y UI:** Tailwind CSS `4`, temas claro/oscuro/sistema, controles de accesibilidad y componentes reutilizables en `src/components/ui/`.
- **Formularios y estado:** React Hook Form + Zod (`v4`) + TanStack React Query.
- **Mapas, gráficos y documentos:** Leaflet (`react-leaflet`), Recharts, React Big Calendar (`date-fns`), `react-signature-canvas`, `jspdf` y Lucide React.
- **Backend y datos:** Supabase (Auth, PostgreSQL + PostGIS, Row Level Security, triggers PL/pgSQL, Storage público/privado y Realtime).

### Estructura de carpetas
```text
src/
├── app/                   # Rutas App Router (públicas, /tenant, /owner, /admin y /api/*)
├── components/            # UI base, layout (Header, BottomNav, RoleSidebarShell), tarjetas, mapas y modales
├── hooks/                 # Hooks compartidos (useProperties, useSavedIds)
├── lib/
│   ├── admin/             # Helpers administrativos de servidor
│   ├── api/               # Helpers HTTP (apiOk, apiError, parseJsonBody, validateUuidParam, supabaseErrorResponse)
│   ├── audit/             # Registro en activity_log desde servidor
│   ├── auth/              # Guards de sesión, suspensión y rol (requireApiAuth, requirePageRole)
│   ├── config/            # Detección de modo Supabase vs modo demo
│   ├── csv/               # Escape seguro contra inyección de fórmulas CSV (safe-csv.ts)
│   ├── date/              # Utilidades deterministas en zona IANA America/Bogota
│   ├── notifications/     # Inserción de notificaciones desde servidor
│   ├── storage/           # Reglas de buckets privados, magic bytes y URLs firmadas
│   ├── supabase/          # Clientes browser, server, admin (service_role) y cliente demo
│   └── validators/        # Re-exportación centralizada de esquemas Zod
├── modules/               # Arquitectura por dominio (repository, service, schemas, types, components)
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
└── proxy.ts               # Protección server-side por sesión, estado de suspensión y rol
scripts/
└── bootstrap-users.ts     # Inicialización CLI controlada de cuentas admin y owner
supabase/
└── migrations/            # Migraciones SQL aditivas ordenadas (0001 a 0012)
tests/                     # Suite automatizada Node test runner (8 archivos de pruebas)
```

---

## 3. Instalación y ejecución

### Requisitos previos
- **Node.js 20+** y **npm 10+**.
- Proyecto en **Supabase** (o modo demo local para demostración sin credenciales).

### 1. Instalar dependencias
```bash
npm install
```

### 2. Configurar `.env.local`
Crea `.env.local` en la raíz (ignorado por Git). Usa tus valores reales únicamente en tu entorno local/despliegue — nunca los subas al repositorio:

```env
# Cliente público de Supabase
NEXT_PUBLIC_SUPABASE_URL=https://tu-proyecto.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=tu_anon_key_ficticia

# Solo servidor / CLI (NUNCA usar prefijo NEXT_PUBLIC_)
SUPABASE_URL=https://tu-proyecto.supabase.co
SUPABASE_SERVICE_ROLE_KEY=tu_service_role_key_ficticia

# Secreto para el endpoint programado de vencimientos (/api/cron/deadlines)
CRON_SECRET=cambia_este_secreto_largo

# Opcional: vigencia predeterminada en días para invitaciones de propietarios (1..90, por defecto 7)
OWNER_INVITATION_DEFAULT_DAYS=7

# Modo demo local (mantener en false cuando Supabase esté configurado)
NEXT_PUBLIC_DEMO_MODE=false
```

> **Modo demo local:** Si dejas vacías las variables de Supabase y defines `NEXT_PUBLIC_DEMO_MODE=true`, la aplicación funciona localmente con almacenamiento en navegador para demostración visual. Nunca se activa cuando Supabase está configurado.

### 3. Ejecutar en desarrollo
```bash
npm run dev
```
La aplicación queda disponible en `http://localhost:3000`.

### 4. Compilar y ejecutar en producción
```bash
npm run build -- --webpack
npm run start
```

---

## 4. Base de datos, migraciones y Storage (Supabase)

### Orden estricto de migraciones (`0001`–`0012`)
Ejecuta los archivos de `supabase/migrations/` en el **SQL Editor de Supabase** en orden ascendente:

1. `0001_init.sql` — Tablas principales, enums, índices, funciones PostGIS y buckets iniciales.
2. `0002_security.sql` — `owner_invitations`, `request_notes`, `handle_new_user()` y primera capa de RLS.
3. `0003_rls_complete.sql` — Políticas RLS por tabla y relación de participantes.
4. `0004_security_hardening.sql` — Rol `admin`, helpers `SECURITY DEFINER`, máquina de estados de solicitudes, protección de contratos/documentos, expiración de invitaciones y notificaciones por trigger.
5. `0005_properties_participant_read.sql` — Lectura controlada de inmuebles para participantes vinculados.
6. `0006_admin_panel.sql` — Suspensión de usuarios, protección del último admin activo, moderación de inmuebles, verificaciones de propietarios y bitácora inmutable (`activity_log`).
7. `0007_phase7_ux_and_requests.sql` — Firma inicial en solicitudes, plazos de 120 h / recordatorios 24 h (`process_request_deadlines()`), mínimo de 4 fotografías y reseñas verificadas.
8. `0008_property_characteristics.sql` — Administración, parqueadero, estrato, antigüedad y sitios cercanos.
9. `0009_bootstrap_role_procedure.sql` — Procedimiento controlado de asignación de roles vía `service_role`.
10. `0010_bootstrap_controlled_lock.sql` — Sellado único de bootstrap (`bootstrap_state`) y bloqueo de administradores suspendidos en `is_admin()`.
11. `0011_p0_security_and_integrity.sql` — Endurecimiento P0 (perfiles, pagos/comprobantes, contratos/firmas, RPC atómico `accept_request_and_create_contract()`, `user_personal_documents` y revocación de `EXECUTE` inseguros).
12. `0012_phase4_functional_integrity.sql` — Eliminación de políticas `FOR ALL` heredadas, `TO authenticated`, y triggers de protección en `visits`, `conversations`, `messages`, `expenses`, `reports` y `owner_verifications`.

### Buckets de Storage

| Bucket | Visibilidad | Uso y validación |
|---|---|---|
| `property-images` | Público (lectura) | Fotografías de inmuebles; mínimo 4 fotos para publicar y limpieza segura sin borrar archivos compartidos (`DELETE /api/properties/[id]/images/[imageId]`). |
| `request-documents` | Privado | Firma inicial y documentos del Filtro 2; validados por magic bytes y servidos solo mediante URLs firmadas (`/api/storage/signed-url`). |
| `signatures` | Privado | Firmas manuscritas PNG de contratos escritas únicamente desde servidor (`service_role`). |
| `payment-receipts` | Privado | Comprobantes de pago (`{tenant_id}/{contract_id}/{uuid}.{ext}`) validados en Storage y bloqueados contra sustitución. |
| `identity-documents` | Privado | Documentos de verificación de identidad de propietarios. |
| `personal-documents` | Privado | Biblioteca personal de documentos del usuario (`user_personal_documents`). |

### Configuración manual requerida en Supabase
1. **Authentication -> URL Configuration:** configurar `Site URL` y `Redirect URLs` incluyendo `<tu-dominio>/auth/callback` (y `http://localhost:3000/auth/callback` en desarrollo).
2. **Database -> Publications (`supabase_realtime`):** habilitar la tabla `public.notifications` en Realtime para entrega instantánea en el encabezado (si no se habilita, la interfaz mantiene respaldo automático al leer, navegar y cada 30 s).
3. **Inicialización de cuenta `admin` y `owner` (opcional vía CLI):**
   ```bash
   # Definir temporalmente BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_OWNER_EMAILS / contraseñas en sesión o .env.local
   npm run bootstrap:users -- --dry-run
   npm run bootstrap:users
   ```
   Retira cualquier contraseña temporal de `.env.local` al terminar.
4. **Cron de vencimientos:** si `pg_cron` no está habilitado en tu plan, programa una llamada periódica a `POST /api/cron/deadlines` con `Authorization: Bearer <CRON_SECRET>`.

---

## 5. Flujos funcionales destacados

- **Inmuebles y catálogo:** filtros combinados, mapa Leaflet, cálculo de descuentos y fechas en `America/Bogota`, videos embebidos seguros (`toSafeVideoEmbedUrl()` restringido a YouTube/Vimeo HTTPS), bloqueo de campos contractuales cuando existe contrato vigente y botón **Reportar inmueble** en `/properties/[id]`.
- **Favoritos y listas:** sincronización optimista en `PropertyCard` y `/tenant/saved`, prevención de duplicados, comparador de hasta 3 inmuebles y gestión completa de listas (crear, renombrar y eliminar).
- **Solicitudes en dos filtros:** postulación con firma manuscrita (Filtro 1), carga privada de documentos, devoluciones controladas (`second_return`), revisión documento por documento con notificación al inquilino y aceptación atómica con creación de contrato (`accept_request_and_create_contract`).
- **Contratos, pagos y gastos:** edición de términos bloqueada tras la primera firma, firma bilateral, renovación (+12 meses en `America/Bogota`) y suspensión con protección de republicación, adjunto de comprobante a cobros pendientes (`POST /api/payments/[id]/receipt`), confirmación/rechazo del propietario y registro/eliminación de gastos vía API (`/api/expenses`).
- **Visitas, mensajería y notificaciones:** agendamiento y gestión de visitas (`POST /api/visits`, `PATCH /api/visits/[id]`) reflejada en calendarios, mensajería restringida a participantes con relación verificable y contador de no leídas sincronizado con deduplicación.
- **Panel administrativo:** suspensión de usuarios, gestión de invitaciones con vigencia configurable y eliminación protegida, moderación no destructiva, resolución protegida de reportes y exportación CSV de auditoría protegida contra inyección de fórmulas.

---

## 6. Pruebas y verificaciones

El repositorio incluye una suite automatizada con el runner nativo de Node (`node --test` + cargador de alias TypeScript `./tests/register-alias.mjs`) que cubre seguridad P0/RLS, fechas `America/Bogota`, API HTTP y flujos de las Fases 1 a 7:

### Ejecutar la suite automatizada completa
En **PowerShell (Windows):**
```powershell
$files = (Get-ChildItem tests\*.test.ts | Sort-Object Name | ForEach-Object { $_.FullName })
node --import ./tests/register-alias.mjs --test @files
```

En **Bash / Linux / macOS:**
```bash
node --import ./tests/register-alias.mjs --test tests/*.test.ts
```

### Validaciones de calidad y compilación
```bash
npm run typecheck            # Verificación de tipos TypeScript (tsc --noEmit)
npm run lint                 # Verificación ESLint
npm run build -- --webpack   # Compilación de producción Next.js
```

### Cobertura de archivos de prueba (`tests/`)
- `tests/architecture-and-api.test.ts` — Sanitización SQL, helpers HTTP, Storage privado, normalización de propiedades y transiciones.
- `tests/bogota-dates.test.ts` — Integridad de fechas `America/Bogota` (medianoche, bisiestos, fin de mes y descuentos).
- `tests/migration-0012-security.test.ts` — Reglas RLS/triggers de `0012`, integridad SHA-256 y APIs de conversaciones/visitas.
- `tests/p0-security-and-flows.test.ts` — Cierre P0, proxy por roles, H-01 a H-05 y contratos/pagos.
- `tests/phase5-contracts-payments-expenses.test.ts` — Contratos (`lifecycle`, `terms`, `sign`), comprobantes (`receipt`), cierre H-07 y gastos API.
- `tests/phase6-requests-properties-visits-notifications.test.ts` — `second_return`, revisión documental, bloqueo contractual, `toSafeVideoEmbedUrl()`, limpieza de fotos en Storage, `PATCH /api/visits/[id]`, favoritos y contador Realtime.
- `tests/phase7-admin-reports-invitations-csv.test.ts` — Reporte de inmuebles, protección de resoluciones administrativas, `owner_invitations` (`POST`/`DELETE`/expiración), escape CSV contra inyección de fórmulas y cierre H-08.
- `tests/ux-error-messages.test.ts` — Traducción amigable de errores de Supabase Auth, validaciones de formularios, carga de archivos, sesión vencida y errores de red/servidor.
