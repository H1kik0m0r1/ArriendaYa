import { requireApiAuth } from "@/lib/auth/server-guard";
import { apiError, apiOk, parseJsonBody, supabaseErrorResponse } from "@/lib/api/http";
import { authorizePrivateStoragePath } from "@/lib/storage/server-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { signedUrlSchema } from "@/lib/validators/schemas";

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;

  const parsed = await parseJsonBody(request, signedUrlSchema, "Solicitud de archivo inválida");
  if (!parsed.ok) return parsed.response;

  const { bucket, path } = parsed.data;
  const isAdmin = profile.role === "admin";
  const dbReader = isAdmin ? (createAdminClient() ?? supabase) : supabase;

  const access = await authorizePrivateStoragePath({
    bucket,
    path,
    userId: user.id,
    isAdmin,
    dbReader,
    userClient: supabase,
  });

  if (!access.ok) {
    return apiError(access.error, access.status);
  }

  const storageClient = createAdminClient() ?? supabase;
  const { data, error } = await storageClient.storage.from(bucket).createSignedUrl(path, 120);
  if (error || !data?.signedUrl) {
    return supabaseErrorResponse(error, "No se pudo firmar la URL", 404);
  }

  return apiOk({ signedUrl: data.signedUrl, expiresIn: 120 });
}
