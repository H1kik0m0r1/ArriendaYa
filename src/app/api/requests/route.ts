import { randomUUID } from "node:crypto";
import { requireApiAuth } from "@/lib/auth/server-guard";
import { apiError, apiOk, parseJsonBody, supabaseErrorResponse } from "@/lib/api/http";
import { decodeSignaturePngDataUrl } from "@/lib/storage/private-files";
import { createAdminClient } from "@/lib/supabase/admin";
import { createRentalRequestSchema } from "@/lib/validators/schemas";

export async function POST(request: Request) {
  const auth = await requireApiAuth(["tenant"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const parsed = await parseJsonBody(request, createRentalRequestSchema, "Datos inválidos");
  if (!parsed.ok) return parsed.response;

  const input = parsed.data;
  const decoded = decodeSignaturePngDataUrl(input.signatureDataUrl);
  if (!decoded.ok) {
    return apiError(decoded.error, 400);
  }
  const sigBytes = decoded.bytes;

  const { data: prop } = await supabase
    .from("properties")
    .select("*")
    .eq("id", input.propertyId)
    .maybeSingle();

  const propRecord = (prop as Record<string, unknown> | null) ?? null;
  const moderationStatus =
    typeof propRecord?.moderation_status === "string" ? propRecord.moderation_status : "active";

  if (!propRecord || propRecord.status !== "published" || moderationStatus !== "active") {
    return apiError("La propiedad no está disponible para solicitudes", 404);
  }
  if (propRecord.owner_id === user.id) {
    return apiError("No puedes solicitar tu propia propiedad", 400);
  }

  const { data: activeReqs } = await supabase
    .from("rental_requests")
    .select("id, status")
    .eq("property_id", input.propertyId)
    .eq("tenant_id", user.id)
    .in("status", ["pending", "first_accepted", "docs_submitted", "returned", "accepted"]);

  if (activeReqs && activeReqs.length > 0) {
    return apiError("Ya tienes una solicitud activa para esta propiedad", 409);
  }

  const admin = createAdminClient();
  if (!admin) {
    return apiError(
      "Falta SUPABASE_SERVICE_ROLE_KEY para almacenar la firma privada de la solicitud.",
      503
    );
  }

  const requestId = randomUUID();
  const signaturePath = `${requestId}/${user.id}/signature/${randomUUID()}.png`;

  const { error: uploadErr } = await admin.storage
    .from("request-documents")
    .upload(signaturePath, sigBytes, { contentType: "image/png", upsert: false });

  if (uploadErr) {
    return supabaseErrorResponse(uploadErr, "No se pudo guardar la firma manuscrita");
  }

  const { data: created, error } = await supabase
    .from("rental_requests")
    .insert({
      id: requestId,
      property_id: input.propertyId,
      tenant_id: user.id,
      status: "pending",
      applicant_full_name: input.applicantFullName,
      applicant_phone: input.applicantPhone,
      rental_reason: input.rentalReason,
      household_size: input.householdSize,
      has_children: input.hasChildren,
      children_count: input.hasChildren ? input.childrenCount : 0,
      has_pets: input.hasPets,
      pets_type: input.hasPets ? (input.petsType?.trim() || null) : null,
      pets_count: input.hasPets ? input.petsCount : 0,
      additional_info: input.additionalInfo?.trim() || null,
      truth_declaration_accepted: true,
      applicant_signature_url: signaturePath,
    })
    .select("id, status, first_deadline")
    .single();

  if (error || !created) {
    await admin.storage.from("request-documents").remove([signaturePath]).catch(() => {});
    return supabaseErrorResponse(error, "Error al crear solicitud");
  }

  return apiOk({ request: created }, 201);
}
