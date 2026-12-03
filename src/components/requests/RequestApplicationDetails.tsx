"use client";

import { Clock, FileCheck2, PenTool, UserCheck } from "lucide-react";
import { formatBogotaDateTime } from "@/lib/date/bogota";
import { getActiveRequestDeadline, getRemainingTimeInfo } from "@/modules/rental-requests/deadlines";
import type { RentalRequest } from "@/modules/rental-requests/types";
import Alert from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";

interface Props {
  req: RentalRequest;
  signatureUrl: string | null;
}

export default function RequestApplicationDetails({ req, signatureUrl }: Props) {
  const deadlineMeta = getActiveRequestDeadline(req);
  const timeInfo = deadlineMeta ? getRemainingTimeInfo(deadlineMeta.deadlineIso) : null;
  const hasExtendedForm = Boolean(req.applicant_full_name || req.rental_reason || req.applicant_signature_url);

  return (
    <div className="space-y-4">
      {deadlineMeta && timeInfo && (
        <Alert
          variant={timeInfo.isExpired ? "error" : timeInfo.isUrgent ? "warning" : "info"}
          title={deadlineMeta.label}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>Límite: {timeInfo.formattedDate}</span>
            <span className="inline-flex items-center gap-1 font-semibold">
              <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{timeInfo.text}</span>
            </span>
          </div>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="font-semibold text-primary-dark">Datos de postulación y declaración</h2>
          </div>
          {req.truth_declaration_accepted && (
            <Badge color="green">
              <span className="inline-flex items-center gap-1">
                <FileCheck2 className="h-3 w-3" aria-hidden="true" />
                <span>Veracidad declarada</span>
              </span>
            </Badge>
          )}
        </CardHeader>
        <CardBody className="space-y-4 text-sm">
          {!hasExtendedForm ? (
            <p className="text-muted">
              Esta solicitud fue creada antes de la ampliación del formulario inicial y no registra datos extendidos.
            </p>
          ) : (
            <>
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-medium text-muted">Nombre completo</dt>
                  <dd className="mt-0.5 font-medium text-foreground">{req.applicant_full_name || "No registrado"}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-muted">Teléfono de contacto</dt>
                  <dd className="mt-0.5 font-medium text-foreground">{req.applicant_phone || "No registrado"}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-muted">Integrantes del hogar</dt>
                  <dd className="mt-0.5 text-foreground">{req.household_size ?? "No registrado"}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-muted">Hijos / menores</dt>
                  <dd className="mt-0.5 text-foreground">
                    {req.has_children ? `Sí (${req.children_count ?? 1})` : "No"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-muted">Mascotas</dt>
                  <dd className="mt-0.5 text-foreground">
                    {req.has_pets ? `Sí — ${req.pets_type || "Mascota"} (${req.pets_count ?? 1})` : "No"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-muted">Fecha de postulación</dt>
                  <dd className="mt-0.5 text-foreground">
                    {formatBogotaDateTime(req.created_at)}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs font-medium text-muted">Motivo del arriendo</dt>
                  <dd className="mt-0.5 whitespace-pre-line text-foreground">
                    {req.rental_reason || "No registrado"}
                  </dd>
                </div>
                {req.additional_info && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-medium text-muted">Información adicional</dt>
                    <dd className="mt-0.5 whitespace-pre-line text-foreground">{req.additional_info}</dd>
                  </div>
                )}
              </dl>

              <div className="border-t border-border pt-3">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
                  <PenTool className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  <span>Firma manuscrita del solicitante</span>
                </div>
                {signatureUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={signatureUrl}
                    alt="Firma manuscrita del solicitante"
                    className="h-24 rounded-lg border border-border bg-white p-2"
                  />
                ) : req.applicant_signature_url ? (
                  <p className="text-xs text-muted">Firma registrada (no disponible temporalmente).</p>
                ) : (
                  <p className="text-xs text-muted">Sin firma manuscrita adjunta.</p>
                )}
              </div>
            </>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
