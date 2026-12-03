export type ServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; status?: number };

export function okResult<T>(data: T): ServiceResult<T> {
  return { ok: true, data };
}

export function errResult<T = never>(error: string, status?: number): ServiceResult<T> {
  return status !== undefined ? { ok: false, error, status } : { ok: false, error };
}

export async function apiJsonFetch<T>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<ServiceResult<T>> {
  try {
    const res = await fetch(input, init);
    const json = (await res.json().catch(() => ({}))) as { error?: string } & T;
    if (!res.ok) {
      if (json.error) {
        return errResult(json.error, res.status);
      }
      if (res.status === 401) {
        return errResult(
          "Tu sesión venció o no has iniciado sesión. Vuelve a iniciar sesión para continuar.",
          401
        );
      }
      if (res.status === 403) {
        return errResult("Esta acción no está disponible para tu tipo de cuenta.", 403);
      }
      if (res.status === 404) {
        return errResult("No encontramos el elemento solicitado. Recarga la página e inténtalo de nuevo.", 404);
      }
      if (res.status >= 500) {
        return errResult(
          "Tuvimos un problema temporal en el servidor. Inténtalo nuevamente en unos segundos.",
          res.status
        );
      }
      return errResult("No pudimos completar esta acción. Revisa los datos e inténtalo de nuevo.", res.status);
    }
    return okResult(json);
  } catch {
    return errResult(
      "No pudimos conectarnos con el servidor. Comprueba tu conexión a internet e inténtalo nuevamente."
    );
  }
}
