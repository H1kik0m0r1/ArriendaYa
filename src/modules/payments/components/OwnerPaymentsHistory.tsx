"use client";
import { useMemo, useState } from "react";
import { ExternalLink, Wallet } from "lucide-react";
import { formatBogotaDate } from "@/lib/date/bogota";
import type { PaymentItem } from "@/modules/payments/types";
import { getPaymentStatusBadge } from "@/modules/shared/status-badges";
import { Badge } from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";

type PaymentFilter = "all" | "reviewable" | "confirmado" | "rechazado";

const REVIEWABLE_STATUSES = new Set(["pendiente", "comprobante_enviado"]);

export default function OwnerPaymentsHistory({
  payments,
  contractNameById,
  onConfirm,
  onRequestReject,
  onOpenReceipt,
}: {
  payments: PaymentItem[];
  contractNameById?: Map<string, string>;
  onConfirm: (id: string) => void;
  onRequestReject: (payment: PaymentItem) => void;
  onOpenReceipt: (path: string) => void;
}) {
  const [filter, setFilter] = useState<PaymentFilter>("all");

  const counts = useMemo(
    () => ({
      all: payments.length,
      reviewable: payments.filter((p) => REVIEWABLE_STATUSES.has(p.status)).length,
      confirmado: payments.filter((p) => p.status === "confirmado").length,
      rechazado: payments.filter((p) => p.status === "rechazado").length,
    }),
    [payments]
  );

  const visiblePayments = useMemo(() => {
    if (filter === "all") return payments;
    if (filter === "reviewable") return payments.filter((p) => REVIEWABLE_STATUSES.has(p.status));
    return payments.filter((p) => p.status === filter);
  }, [filter, payments]);

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-semibold text-foreground">Historial de pagos</h2>
          <p className="text-xs text-muted">
            Revisa comprobantes enviados y confirma o rechaza pagos pendientes.
          </p>
        </div>
        {payments.length > 0 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar pagos por estado">
            {(
              [
                { key: "all", label: `Todos (${counts.all})` },
                { key: "reviewable", label: `Por revisar (${counts.reviewable})` },
                { key: "confirmado", label: `Confirmados (${counts.confirmado})` },
                { key: "rechazado", label: `Rechazados (${counts.rechazado})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                aria-pressed={filter === opt.key}
                onClick={() => setFilter(opt.key)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  filter === opt.key
                    ? "bg-primary-btn text-white"
                    : "border border-border bg-card text-muted hover:bg-surface-secondary hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </CardHeader>
      <CardBody>
        {payments.length === 0 ? (
          <EmptyState
            icon={<Wallet className="h-6 w-6" />}
            title="Sin pagos registrados"
            message="Cuando registres cobros o tu inquilino suba comprobantes aparecerán aquí."
          />
        ) : visiblePayments.length === 0 ? (
          <EmptyState
            icon={<Wallet className="h-6 w-6" />}
            title="Sin pagos en este estado"
            message="Cambia el filtro superior para consultar otros movimientos."
            action={
              <Button type="button" size="sm" variant="secondary" onClick={() => setFilter("all")}>
                Ver todos los pagos
              </Button>
            }
          />
        ) : (
          <ul className="flex flex-col gap-2.5">
            {visiblePayments.map((p) => {
              const badge = getPaymentStatusBadge(p.status);
              const isReviewable = REVIEWABLE_STATUSES.has(p.status);
              const canConfirm =
                isReviewable &&
                !(p.status === "comprobante_enviado" && (!p.receipt_url || !p.receipt_url.trim()));

              return (
                <li
                  key={p.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-3.5 text-sm transition-colors hover:border-primary/30 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-foreground">{p.concept || "Pago"}</p>
                      <span className="font-bold tabular-nums text-primary-dark">
                        ${Number(p.amount).toLocaleString("es-CO")}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      <span>{formatBogotaDate(p.date)}</span>
                      {p.contract_id && contractNameById?.get(p.contract_id) && (
                        <span className="truncate">{contractNameById.get(p.contract_id)}</span>
                      )}
                      {p.receipt_url && (
                        <button
                          type="button"
                          onClick={() => onOpenReceipt(p.receipt_url!)}
                          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                        >
                          <span>Ver comprobante</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge color={badge.color}>{badge.label}</Badge>
                    {isReviewable && (
                      <>
                        {canConfirm && (
                          <Button size="sm" variant="secondary" onClick={() => onConfirm(p.id)}>
                            Confirmar
                          </Button>
                        )}
                        <Button size="sm" variant="danger" onClick={() => onRequestReject(p)}>
                          Rechazar
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
