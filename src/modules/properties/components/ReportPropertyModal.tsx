"use client";
import { useState } from "react";
import { Flag } from "lucide-react";
import { reportCreateSchema } from "@/modules/reports/schemas";
import { createReport } from "@/modules/reports/service";
import Alert from "@/components/ui/Alert";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";

const REPORT_REASON_OPTIONS = [
  { value: "Información falsa o engañosa", label: "Información falsa o engañosa" },
  { value: "Posible fraude o suplantación", label: "Posible fraude o suplantación" },
  { value: "Precio o condiciones inconsistentes", label: "Precio o condiciones inconsistentes" },
  { value: "Fotos inapropiadas o no corresponden", label: "Fotos inapropiadas o no corresponden" },
  { value: "Otro", label: "Otro motivo" },
];

export default function ReportPropertyModal({
  open,
  propertyId,
  propertyName,
  onClose,
  onReported,
}: {
  open: boolean;
  propertyId: string;
  propertyName: string;
  onClose: () => void;
  onReported: () => void;
}) {
  const [selectedReason, setSelectedReason] = useState(REPORT_REASON_OPTIONS[0].value);
  const [customReason, setCustomReason] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleClose = () => {
    if (submitting) return;
    setError("");
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const finalReason = selectedReason === "Otro" ? customReason.trim() : selectedReason;
    const parsed = reportCreateSchema.safeParse({
      propertyId,
      reason: finalReason,
      description: description.trim(),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || "Revisa los datos del reporte");
      return;
    }

    setSubmitting(true);
    const res = await createReport(parsed.data);
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error);
      return;
    }

    setSelectedReason(REPORT_REASON_OPTIONS[0].value);
    setCustomReason("");
    setDescription("");
    setError("");
    onReported();
  };

  return (
    <Modal open={open} onClose={handleClose} title="Reportar inmueble" className="max-w-md">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
        <div className="flex items-start gap-2 rounded-xl border border-border bg-surface-secondary/70 p-3 text-xs text-muted">
          <Flag className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <p>
            Estás reportando <span className="font-semibold text-foreground">{propertyName}</span>.
            Nuestro equipo administrativo revisará la incidencia.
          </p>
        </div>

        <Select
          label="Motivo del reporte"
          value={selectedReason}
          onChange={(e) => setSelectedReason(e.target.value)}
          options={REPORT_REASON_OPTIONS}
        />

        {selectedReason === "Otro" && (
          <Input
            label="Especifica el motivo"
            placeholder="Ej. Dirección incorrecta o publicación duplicada"
            required
            maxLength={160}
            value={customReason}
            onChange={(e) => setCustomReason(e.target.value)}
          />
        )}

        <Textarea
          label="Descripción detallada"
          rows={4}
          required
          placeholder="Cuéntanos qué irregularidad encontraste (mínimo 10 caracteres)..."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />

        {error && <Alert variant="error">{error}</Alert>}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={submitting} onClick={handleClose}>
            Cancelar
          </Button>
          <Button type="submit" variant="danger" loading={submitting}>
            Enviar reporte
          </Button>
        </div>
      </form>
    </Modal>
  );
}
