import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth/server-guard";
import { PRIVATE_BUCKET_RULES, hasValidMagicBytes } from "@/lib/storage/private-files";
import { createAdminClient } from "@/lib/supabase/admin";
import { createRentalRequestSchema } from "@/lib/validators/schemas";

export async function POST(request: Request) {
  const auth = await requireApiAuth(["tenant"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const body = await request.json().catch(() => null);
  const parsed = createRentalRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Datos inválidos" }, { status: 400 });
  }

  const input = parsed.data;
  const base64Data = input.signatureDataUrl.replace(/^data:image\/png;base64,/, "");
  let sigBytes: Uint8Array;
  try {
    sigBytes = Uint8Array.from(Buffer.from(base64Data, "base64"));
  } catch {
    return NextResponse.json({ error: "Firma PNG inválida" }, { status: 400 });
  }

  if (sigBytes.length === 0 || sigBytes.length > PRIVATE_BUCKET_RULES.signatures.maxSizeBytes) {
    return NextResponse.json({ error: "Tamaño de firma inválido (máximo 2MB)" }, { status: 400 });
  }
  if (!hasValidMagicBytes(sigBytes, "image/png")) {
    return NextResponse.json({ error: "La firma debe ser una imagen PNG válida" }, { status: 400 });
  }

  const { data: prop } = await supabase
    .from("properties")
    .select("*")
    .eq("id", input.propertyId)
    .single();

  const propRecord = (prop as Record<string, unknown> | null) ?? null;
  const moderationStatus =
    typeof propRecord?.moderation_status === "string" ? propRecord.moderation_status : "active";

  if (!propRecord || propRecord.status !== "published" || moderationStatus !== "active") {
    return NextResponse.json({ error: "La propiedad no está disponible para solicitudes" }, { status: 404 });
  }
  if (propRecord.owner_id === user.id) {
    return NextResponse.json({ error: "No puedes solicitar tu propia propiedad" }, { status: 400 });
  }

  const { data: activeReqs } = await supabase
    .from("rental_requests")
    .select("id, status")
    .eq("property_id", input.propertyId)
    .eq("tenant_id", user.id)
    .in("status", ["pending", "first_accepted", "docs_submitted", "returned", "accepted"]);

  if (activeReqs && activeReqs.length > 0) {
    return NextResponse.json({ error: "Ya tienes una solicitud activa para esta propiedad" }, { status: 409 });
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Falta SUPABASE_SERVICE_ROLE_KEY para almacenar la firma privada de la solicitud." },
      { status: 503 }
    );
  }

  const requestId = randomUUID();
  const signaturePath = `${requestId}/${user.id}/signature/${randomUUID()}.png`;

  const { error: uploadErr } = await admin.storage
    .from("request-documents")
    .upload(signaturePath, sigBytes, { contentType: "image/png", upsert: false });

  if (uploadErr) {
    return NextResponse.json(
      { error: uploadErr.message || "No se pudo guardar la firma manuscrita" },
      { status: 400 }
    );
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
    return NextResponse.json({ error: error?.message || "Error al crear solicitud" }, { status: 400 });
  }

  return NextResponse.json({ request: created }, { status: 201 });
}
