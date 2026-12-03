/**
 * Sanitiza un término de búsqueda antes de interpolarlo en filtros PostgREST `.or(...)`.
 * Elimina operadores/delimitadores de PostgREST (`,`, `(`, `)`, `*`, `\`, comillas, NUL)
 * y escapa comodines LIKE (`%`, `_`) para evitar errores de sintaxis o inyección de cláusulas.
 */
export function sanitizePostgrestSearchTerm(raw: string): string {
  const cleaned = raw
    .normalize("NFC")
    .replace(/[\0,()*\\"'`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);

  if (!cleaned) return "";

  return cleaned.replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export function buildPropertySearchOrFilter(raw?: string | null): string | null {
  if (!raw) return null;
  const term = sanitizePostgrestSearchTerm(raw);
  if (!term) return null;
  return `name.ilike.%${term}%,location.ilike.%${term}%`;
}
