import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  apiError,
  apiOk,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import { createAdminClient } from "@/lib/supabase/admin";
import { MIN_PHOTOS_TO_PUBLISH } from "@/modules/properties/payload";
import { extractPropertyImageStoragePath } from "@/modules/properties/storage";

export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ id: string; imageId: string }> }
) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;
  const { id, imageId } = await ctx.params;

  const invalidPropId = validateUuidParam(id, "Identificador de propiedad inválido");
  if (invalidPropId) return invalidPropId;

  const invalidImgId = validateUuidParam(imageId, "Identificador de imagen inválido");
  if (invalidImgId) return invalidImgId;

  const { data: prop } = await supabase
    .from("properties")
    .select("id, owner_id, status")
    .eq("id", id)
    .maybeSingle();

  if (!prop) {
    return apiError("Propiedad no encontrada", 404);
  }
  if (prop.owner_id !== user.id && profile.role !== "admin") {
    return apiError("No autorizado para modificar las fotografías de este inmueble", 403);
  }

  const { data: targetImage } = await supabase
    .from("property_images")
    .select("id, property_id, url")
    .eq("id", imageId)
    .eq("property_id", id)
    .maybeSingle();

  if (!targetImage) {
    return apiError("Fotografía no encontrada en este inmueble", 404);
  }

  if (prop.status === "published") {
    const { count } = await supabase
      .from("property_images")
      .select("id", { count: "exact", head: true })
      .eq("property_id", id);

    if ((count ?? 0) <= MIN_PHOTOS_TO_PUBLISH) {
      return apiError(
        `Un inmueble publicado debe conservar al menos ${MIN_PHOTOS_TO_PUBLISH} fotografías.`,
        409
      );
    }
  }

  const refClient = createAdminClient() ?? supabase;
  const { count: otherRefCount, error: refErr } = await refClient
    .from("property_images")
    .select("id", { count: "exact", head: true })
    .eq("url", targetImage.url)
    .neq("id", imageId);

  const { data: deleted, error: delErr } = await supabase
    .from("property_images")
    .delete()
    .eq("id", imageId)
    .eq("property_id", id)
    .select("id")
    .maybeSingle();

  if (delErr) {
    return supabaseErrorResponse(delErr, "No se pudo eliminar la fotografía");
  }
  if (!deleted) {
    return apiError("La fotografía ya fue eliminada o no existe", 404);
  }

  const storagePath = extractPropertyImageStoragePath(targetImage.url);
  if (!storagePath) {
    return apiOk({ ok: true, storageDeleted: false, reason: "external_or_unmanaged_url" });
  }

  // Si hubo error al contar referencias o existe al menos otra referencia, no borramos de Storage
  if (refErr || (otherRefCount ?? 0) > 0) {
    return apiOk({
      ok: true,
      storageDeleted: false,
      sharedReference: !refErr && (otherRefCount ?? 0) > 0,
      warning: refErr
        ? "Fotografía eliminada del inmueble, pero no se pudo verificar si el archivo es compartido; se conservó en Storage."
        : undefined,
    });
  }

  const { error: storageErr } = await refClient.storage
    .from("property-images")
    .remove([storagePath]);

  if (storageErr) {
    console.warn("[property-images] No se pudo eliminar objeto de Storage:", storageErr.message);
    return apiOk({
      ok: true,
      storageDeleted: false,
      warning: "Fotografía eliminada del inmueble, pero ocurrió un error al limpiar el archivo en Storage.",
    });
  }

  return apiOk({ ok: true, storageDeleted: true, path: storagePath });
}
