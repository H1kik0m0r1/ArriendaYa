"use client";

import { useRef, useState, type ComponentProps, type ComponentType, type Ref } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import type SignatureCanvasType from "react-signature-canvas";
import { createClient } from "@/lib/supabase/client";
import { createRentalRequestSchema } from "@/modules/rental-requests/schemas";
import { createRentalRequest } from "@/modules/rental-requests/service";
import Alert from "@/components/ui/Alert";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import Textarea from "@/components/ui/Textarea";
import { useToast } from "@/components/ui/Toast";

const SignatureCanvas = dynamic(() => import("react-signature-canvas"), {
  ssr: false,
}) as unknown as ComponentType<ComponentProps<typeof SignatureCanvasType> & { ref?: Ref<SignatureCanvasType> }>;

export default function RequestButton({ propertyId, ownerId }: { propertyId: string; ownerId: string }) {
  const router = useRouter();
  const toast = useToast();
  const sigRef = useRef<SignatureCanvasType | null>(null);

  const [checkingAuth, setCheckingAuth] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [inlineMsg, setInlineMsg] = useState("");
  const [formError, setFormError] = useState("");

  const [applicantFullName, setApplicantFullName] = useState("");
  const [applicantPhone, setApplicantPhone] = useState("");
  const [rentalReason, setRentalReason] = useState("");
  const [householdSize, setHouseholdSize] = useState("1");
  const [hasChildren, setHasChildren] = useState(false);
  const [childrenCount, setChildrenCount] = useState("1");
  const [hasPets, setHasPets] = useState(false);
  const [petsType, setPetsType] = useState("");
  const [petsCount, setPetsCount] = useState("1");
  const [additionalInfo, setAdditionalInfo] = useState("");
  const [truthDeclarationAccepted, setTruthDeclarationAccepted] = useState(false);

  const openApplicationModal = async () => {
    setInlineMsg("");
    setFormError("");
    setCheckingAuth(true);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        router.push("/login");
        return;
      }
      if (user.id === ownerId) {
        setInlineMsg("No puedes solicitar tu propia propiedad.");
        return;
      }
      const { data: profile } = await supabase
        .from("profiles")
        .select("full_name, phone, role")
        .eq("id", user.id)
        .maybeSingle();

      if (profile?.role && profile.role !== "tenant") {
        setInlineMsg("Solo las cuentas de inquilino pueden enviar solicitudes de arriendo.");
        return;
      }

      if (profile?.full_name && !applicantFullName) setApplicantFullName(profile.full_name);
      if (profile?.phone && !applicantPhone) setApplicantPhone(profile.phone);
      setModalOpen(true);
    } finally {
      setCheckingAuth(false);
    }
  };

  const clearSignature = () => {
    sigRef.current?.clear();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");

    if (!sigRef.current || sigRef.current.isEmpty()) {
      setFormError("Debes dibujar tu firma manuscrita antes de enviar la solicitud.");
      return;
    }

    const signatureDataUrl = sigRef.current.toDataURL("image/png");
    const parsed = createRentalRequestSchema.safeParse({
      propertyId,
      applicantFullName,
      applicantPhone,
      rentalReason,
      householdSize: Number(householdSize),
      hasChildren,
      childrenCount: hasChildren ? Number(childrenCount) : 0,
      hasPets,
      petsType: hasPets ? petsType : null,
      petsCount: hasPets ? Number(petsCount) : 0,
      additionalInfo: additionalInfo.trim() ? additionalInfo.trim() : null,
      truthDeclarationAccepted,
      signatureDataUrl,
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || "Revisa los campos obligatorios del formulario.");
      return;
    }

    setSubmitting(true);
    const res = await createRentalRequest(parsed.data, ownerId);
    setSubmitting(false);

    if (!res.ok) {
      if (res.error === "UNAUTHENTICATED") {
        router.push("/login");
        return;
      }
      setFormError(res.error);
      return;
    }

    setModalOpen(false);
    toast.show("Solicitud enviada correctamente. El propietario tiene 120 horas para responder el Filtro 1.", "success");
    router.push(res.data.id ? `/tenant/requests/${res.data.id}` : "/tenant/requests");
  };

  return (
    <div>
      <Button type="button" onClick={() => void openApplicationModal()} loading={checkingAuth} className="w-full">
        Solicitar arriendo
      </Button>
      {inlineMsg && <p className="mt-2 text-xs text-muted">{inlineMsg}</p>}

      <Modal open={modalOpen} onClose={() => !submitting && setModalOpen(false)} title="Formulario inicial de arriendo">
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5" noValidate>
          <p className="text-xs text-muted">
            Completa tus datos para el Filtro 1. Una vez enviada la solicitud, estos datos y tu firma quedan bloqueados.
          </p>

          <Input
            label="Nombre completo"
            value={applicantFullName}
            onChange={(e) => setApplicantFullName(e.target.value)}
            placeholder="Ej. María Camila Pérez"
            required
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="Teléfono de contacto"
              value={applicantPhone}
              onChange={(e) => setApplicantPhone(e.target.value)}
              placeholder="Ej. 3001234567"
              required
            />
            <Input
              label="Integrantes del hogar"
              type="number"
              min={1}
              max={50}
              value={householdSize}
              onChange={(e) => setHouseholdSize(e.target.value)}
              required
            />
          </div>

          <Textarea
            label="Motivo del arriendo"
            rows={2}
            value={rentalReason}
            onChange={(e) => setRentalReason(e.target.value)}
            placeholder="Ej. Traslado laboral o estudio en la zona..."
            required
          />

          <div className="space-y-2 rounded-lg border border-border bg-surface-secondary p-3">
            <label className="flex min-h-[32px] cursor-pointer items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={hasChildren}
                onChange={(e) => setHasChildren(e.target.checked)}
              />
              <span>Conviven hijos o menores de edad</span>
            </label>
            {hasChildren && (
              <Input
                label="Cantidad de hijos / menores"
                type="number"
                min={1}
                max={30}
                value={childrenCount}
                onChange={(e) => setChildrenCount(e.target.value)}
              />
            )}

            <label className="flex min-h-[32px] cursor-pointer items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={hasPets}
                onChange={(e) => setHasPets(e.target.checked)}
              />
              <span>Tengo mascotas</span>
            </label>
            {hasPets && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Tipo de mascota"
                  value={petsType}
                  onChange={(e) => setPetsType(e.target.value)}
                  placeholder="Ej. Perro pequeño, gato"
                />
                <Input
                  label="Cantidad de mascotas"
                  type="number"
                  min={1}
                  max={30}
                  value={petsCount}
                  onChange={(e) => setPetsCount(e.target.value)}
                />
              </div>
            )}
          </div>

          <Textarea
            label="Información adicional (opcional)"
            rows={2}
            value={additionalInfo}
            onChange={(e) => setAdditionalInfo(e.target.value)}
            placeholder="Horarios de mudanza, referencias u observaciones..."
          />

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-foreground">Firma manuscrita (PNG obligatorio)</label>
              <Button type="button" size="sm" variant="ghost" onClick={clearSignature}>
                Limpiar firma
              </Button>
            </div>
            <SignatureCanvas
              ref={(instance: SignatureCanvasType | null) => {
                sigRef.current = instance;
              }}
              canvasProps={{
                className: "w-full h-36 rounded-lg border border-border bg-white touch-none",
                "aria-label": "Lienzo de firma del solicitante",
              }}
            />
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-surface-secondary p-3 text-xs text-foreground">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={truthDeclarationAccepted}
              onChange={(e) => setTruthDeclarationAccepted(e.target.checked)}
            />
            <span>
              Declaro bajo la gravedad de juramento que la información suministrada es verídica, verificable y autorizo su revisión dentro del proceso de arriendo.
            </span>
          </label>

          {formError && <Alert variant="error">{formError}</Alert>}

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" disabled={submitting} onClick={() => setModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={submitting}>
              Enviar solicitud y firma
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
