"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Clock } from "lucide-react";
import { REQUEST_STATUSES } from "@/lib/constants";
import {
  getActiveRequestDeadline,
  getRemainingTimeInfo,
  isFinalRequestStatus,
  partitionRequestsByStage,
} from "@/modules/rental-requests/deadlines";
import type { RentalRequest } from "@/modules/rental-requests/types";
import { getRequestStatusBadge } from "@/modules/shared/status-badges";
import { Badge } from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card, CardBody } from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import Select from "@/components/ui/Select";

type StageTab = "all" | "filter1" | "filter2" | "final";

interface Props {
  role: "tenant" | "owner";
  requests: RentalRequest[];
  statusFilter: string;
  onStatusFilterChange: (nextStatus: string) => void;
}

function RequestStageRow({ role, req }: { role: "tenant" | "owner"; req: RentalRequest }) {
  const badge = getRequestStatusBadge(req.status);
  const deadlineMeta = getActiveRequestDeadline(req);
  const timeInfo = deadlineMeta ? getRemainingTimeInfo(deadlineMeta.deadlineIso) : null;
  const href = role === "owner" ? `/owner/requests/${req.id}` : `/tenant/requests/${req.id}`;
  const isFinal = isFinalRequestStatus(req.status);

  return (
    <li>
      <Card
        className={`transition-colors hover:border-primary/40 ${
          req.status === "returned" ? "border-amber-400/70 dark:border-amber-600/60" : ""
        }`}
      >
        <CardBody className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold text-primary-dark">
                {req.property?.name || (role === "owner" ? "Inmueble" : "Propiedad")}
              </p>
              <Badge color={badge.color}>{badge.label}</Badge>
              {isFinal && <Badge color="gray">Estado final</Badge>}
            </div>

            {role === "owner" && (
              <p className="text-xs text-muted">
                Solicitante: {req.applicant_full_name || `${req.tenant_id.slice(0, 8)}…`}
              </p>
            )}

            {deadlineMeta && timeInfo && (
              <p
                className={`inline-flex flex-wrap items-center gap-1.5 text-xs ${
                  timeInfo.isExpired
                    ? "font-medium text-red-700 dark:text-red-300"
                    : timeInfo.isUrgent
                      ? "font-medium text-amber-700 dark:text-amber-300"
                      : "text-muted"
                }`}
              >
                <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {deadlineMeta.label}: {timeInfo.formattedDate} · {timeInfo.text}
                </span>
              </p>
            )}

            {isFinal && req.rejection_reason && req.status !== "accepted" && (
              <p className="text-xs text-muted">{req.rejection_reason}</p>
            )}
            {req.status === "returned" && req.return_message && (
              <p className="text-xs text-amber-800 dark:text-amber-200">
                Corrección solicitada: {req.return_message}
              </p>
            )}
          </div>

          <Link
            href={href}
            className="inline-flex min-h-[38px] items-center gap-1.5 self-start rounded-lg border border-border bg-card px-3.5 py-1.5 text-sm font-medium text-primary hover:bg-primary-light/60 sm:self-auto"
          >
            <span>{isFinal ? "Ver detalle (solo lectura)" : role === "owner" ? "Gestionar" : "Ver detalle"}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </CardBody>
      </Card>
    </li>
  );
}

export default function RequestsPipelineView({
  role,
  requests,
  statusFilter,
  onStatusFilterChange,
}: Props) {
  const [tab, setTab] = useState<StageTab>("all");
  const { filter1, filter2, filter2Returned, filter2ActiveRest, finalized } =
    partitionRequestsByStage(requests);

  const tabs: { id: StageTab; label: string; count: number }[] = [
    { id: "all", label: "Todas", count: requests.length },
    { id: "filter1", label: "Filtro 1", count: filter1.length },
    { id: "filter2", label: "Filtro 2", count: filter2.length },
    { id: "final", label: "Finalizadas", count: finalized.length },
  ];

  const showFilter1 = (tab === "all" || tab === "filter1") && filter1.length > 0;
  const showFilter2 = (tab === "all" || tab === "filter2") && filter2.length > 0;
  const showFinal = (tab === "all" || tab === "final") && finalized.length > 0;
  const nothingInSelectedTab = !showFilter1 && !showFilter2 && !showFinal;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Etapas de solicitud">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                tab === t.id
                  ? "border-primary-btn bg-primary-btn text-white"
                  : "border-border bg-card text-foreground hover:bg-surface-secondary"
              }`}
            >
              {t.label} ({t.count})
            </button>
          ))}
        </div>

        <div className="w-full sm:w-64">
          <Select
            aria-label="Filtrar solicitudes por estado"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value)}
            options={[
              { value: "", label: "Todos los estados" },
              ...Object.entries(REQUEST_STATUSES).map(([k, v]) => ({ value: k, label: v })),
            ]}
          />
        </div>
      </div>

      {nothingInSelectedTab ? (
        <EmptyState
          title="No hay solicitudes"
          message={
            statusFilter
              ? "No hay solicitudes que coincidan con el estado seleccionado."
              : "No hay solicitudes en esta etapa."
          }
          action={
            statusFilter || tab !== "all" ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (statusFilter) onStatusFilterChange("");
                  if (tab !== "all") setTab("all");
                }}
              >
                Ver todos los estados
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-6">
          {showFilter1 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-primary-dark">
                  Filtro 1 — Evaluación inicial ({filter1.length})
                </h2>
              </div>
              <ul className="flex flex-col gap-3">
                {filter1.map((r) => (
                  <RequestStageRow key={r.id} role={role} req={r} />
                ))}
              </ul>
            </section>
          )}

          {showFilter2 && (
            <section className="space-y-4">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-primary-dark">
                Filtro 2 — Documentación y decisión ({filter2.length})
              </h2>

              {filter2Returned.length > 0 && (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                    Devueltas para corrección ({filter2Returned.length})
                  </p>
                  <ul className="flex flex-col gap-3">
                    {filter2Returned.map((r) => (
                      <RequestStageRow key={r.id} role={role} req={r} />
                    ))}
                  </ul>
                </div>
              )}

              {filter2ActiveRest.length > 0 && (
                <div className="space-y-2.5">
                  <p className="text-xs font-medium text-muted">
                    Pre-aceptadas y en revisión ({filter2ActiveRest.length})
                  </p>
                  <ul className="flex flex-col gap-3">
                    {filter2ActiveRest.map((r) => (
                      <RequestStageRow key={r.id} role={role} req={r} />
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {showFinal && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
                Estados finales — Informativos ({finalized.length})
              </h2>
              <ul className="flex flex-col gap-3">
                {finalized.map((r) => (
                  <RequestStageRow key={r.id} role={role} req={r} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
