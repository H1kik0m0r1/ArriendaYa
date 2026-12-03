const FORMULA_TRIGGER_RE = /^[\s\x00-\x1f]*[=+\-@]|^[\t\r\n]/;

/**
 * Neutraliza fórmulas peligrosas (CSV / Formula Injection) al abrir exportaciones
 * en Excel, LibreOffice Calc o Google Sheets, sin destruir la información original.
 */
export function sanitizeCsvFormula(raw: string): string {
  if (!raw) return raw;
  if (FORMULA_TRIGGER_RE.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

/**
 * Formatea y escapa de forma segura una celda CSV (RFC 4180 + protección contra fórmulas).
 */
export function csvCell(value: unknown): string {
  const safe = sanitizeCsvFormula(String(value ?? ""));
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}
