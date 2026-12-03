// Las invitaciones de propietarios se gestionan exclusivamente en el servidor (tabla owner_invitations).
export const PROPERTY_TYPES = [
  "Apartamento",
  "Casa",
  "Habitación",
  "Estudio",
  "Cabaña",
  "Finca",
  "Local comercial",
  "Oficina",
  "Bodega",
];

export const RENTAL_TYPES = [
  { value: "vivienda", label: "Vivienda" },
  { value: "recreativo", label: "Recreativo" },
] as const;

export const PRICE_PERIODS = [
  { value: "mes", label: "por mes" },
  { value: "dia", label: "por día" },
  { value: "hora", label: "por hora" },
] as const;

export const LABOR_PROFILES = [
  { value: "empleado", label: "Empleado" },
  { value: "independiente", label: "Independiente" },
  { value: "pensionado", label: "Pensionado" },
] as const;

export const REQUEST_STATUSES = {
  pending: "Pendiente (1er filtro)",
  first_accepted: "Aceptada (subir documentos)",
  docs_submitted: "Documentos enviados (2º filtro)",
  returned: "Devuelta (corregir)",
  accepted: "Aceptada (contrato)",
  rejected: "Rechazada",
  expired: "Expirada",
  property_rented: "Propiedad ya alquilada",
} as const;

export const REQUIRED_DOCS_VIVIENDA = [
  "Cédula de ciudadanía o extranjería (ampliada al 150%)",
  "Formulario de solicitud de arrendamiento diligenciado y firmado",
  "Extractos bancarios de los últimos 3 meses",
];

export const REQUIRED_DOCS_RECREATIVO = [
  "Cédula de ciudadanía o extranjería (ampliada al 150%)",
  "Formulario de solicitud de arrendamiento diligenciado y firmado",
  "Extractos bancarios de los últimos 3 meses",
];

export const LABOR_DOCS = {
  empleado: [
    "Certificado laboral original (sueldo, cargo, antigüedad, <30 días)",
    "Últimos 3 a 6 comprobantes de pago de nómina (colillas)",
  ],
  independiente: [
    "RUT actualizado (expedido en los últimos 30 días)",
    "Declaración de renta del último año",
    "Certificación de ingresos por contador público (con tarjeta profesional)",
  ],
  pensionado: [
    "Certificado o comprobante de pago de la pensión",
    "Extractos bancarios recientes",
  ],
};

export const COSIGNER_DOCS = [
  "Fotocopia de la cédula de ciudadanía",
  "Certificados de ingresos (según perfil)",
  "Certificado de Tradición y Libertad (si se exige finca raíz)",
];

export const PARKING_TYPES = [
  { value: "privado", label: "Privado" },
  { value: "cubierto", label: "Cubierto" },
  { value: "descubierto", label: "Descubierto" },
  { value: "compartido", label: "Compartido" },
] as const;

export const PROPERTY_AGE_CATEGORIES = [
  { value: "nuevo", label: "Nuevo" },
  { value: "usado_reciente", label: "Usado reciente" },
  { value: "antiguo", label: "Antiguo" },
] as const;

export const NEARBY_PLACE_CATEGORIES = [
  { value: "mall", label: "Centros comerciales" },
  { value: "school", label: "Escuelas y colegios" },
  { value: "university", label: "Universidades" },
  { value: "medical", label: "Hospitales y centros médicos" },
  { value: "supermarket", label: "Supermercados" },
  { value: "park", label: "Parques y zonas recreativas" },
  { value: "transit", label: "Transporte público" },
] as const;

export const STRATUM_OPTIONS = [1, 2, 3, 4, 5, 6] as const;
