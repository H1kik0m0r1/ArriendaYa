"use client";
import { Calendar, Flag, Link2, Mail, MessageCircle, Phone } from "lucide-react";
import { formatBogotaDate, isBogotaDiscountActive } from "@/lib/date/bogota";
import {
  formatAdministrationSummary,
  formatParkingSummary,
} from "@/modules/properties/characteristics";
import type { Property } from "@/modules/properties/types";
import RequestButton from "@/components/property/RequestButton";
import { Badge } from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card, CardBody } from "@/components/ui/Card";

export default function PropertyBookingSidebar({
  property,
  onOpenVisitModal,
  onOpenReportModal,
}: {
  property: Property;
  onOpenVisitModal: () => void;
  onOpenReportModal?: () => void;
}) {
  const priceSuffix =
    property.price_period === "mes" ? "/mes" : property.price_period === "dia" ? "/día" : "/hora";
  const adminSummary = formatAdministrationSummary(property);
  const parkingSummary = formatParkingSummary(property);
  const hasActiveDiscount = isBogotaDiscountActive(property.discount_percent, property.discount_until);

  return (
    <Card className="shadow-sm md:sticky md:top-24">
      <CardBody className="space-y-4">
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
            Canon de arrendamiento
          </p>
          <div className="text-3xl font-bold tracking-tight tabular-nums text-primary-dark">
            ${new Intl.NumberFormat("es-CO").format(property.price)}
            <span className="text-sm font-normal text-muted"> {priceSuffix}</span>
          </div>

          {adminSummary.mode === "included" && (
            <Badge color="green">Administración incluida en el canon</Badge>
          )}
          {adminSummary.mode === "separate" && (
            <div className="space-y-1 rounded-xl border border-border bg-surface-secondary/60 p-3 text-xs">
              <p className="font-medium text-foreground">Administración adicional (no incluida)</p>
              {adminSummary.fee != null ? (
                <>
                  <p className="text-muted">
                    Valor mensual: +${new Intl.NumberFormat("es-CO").format(adminSummary.fee)}
                  </p>
                  {adminSummary.estimatedMonthlyTotal != null && (
                    <p className="border-t border-border pt-1 font-semibold text-primary-dark">
                      Total mensual estimado: $
                      {new Intl.NumberFormat("es-CO").format(adminSummary.estimatedMonthlyTotal)} /mes
                    </p>
                  )}
                </>
              ) : (
                <p className="text-muted">Valor mensual por confirmar con el propietario.</p>
              )}
            </div>
          )}
          {adminSummary.mode === "unspecified" && (
            <p className="text-xs text-muted">
              Administración: no especificada por el propietario.
            </p>
          )}

          {hasActiveDiscount && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Badge color="red">Descuento {property.discount_percent}%</Badge>
              {property.discount_until && (
                <span className="text-xs text-muted">
                  Vigente hasta {formatBogotaDate(property.discount_until)}
                </span>
              )}
            </div>
          )}
        </div>

        {(property.stratum != null || parkingSummary.shortLabel) && (
          <div className="flex flex-wrap gap-1.5 border-t border-border pt-3 text-xs text-muted">
            {property.stratum != null && (
              <span className="rounded-lg border border-border bg-surface-secondary/70 px-2.5 py-1">
                Estrato {property.stratum}
              </span>
            )}
            {parkingSummary.shortLabel && (
              <span className="rounded-lg border border-border bg-surface-secondary/70 px-2.5 py-1">
                {parkingSummary.shortLabel}
              </span>
            )}
          </div>
        )}

        <div className="space-y-2.5 border-t border-border pt-3">
          <RequestButton propertyId={property.id} ownerId={property.owner_id} />
          <Button type="button" variant="secondary" className="w-full" onClick={onOpenVisitModal}>
            <Calendar className="h-4 w-4" aria-hidden="true" />
            <span>Agendar visita</span>
          </Button>
          {property.whatsapp_contact && (
            <a
              href={`https://wa.me/${property.whatsapp_contact}?text=${encodeURIComponent(
                "Hola, me interesa el inmueble: " + property.name
              )}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-emerald-800"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              <span>Contactar por WhatsApp</span>
            </a>
          )}
          {onOpenReportModal && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full text-muted hover:text-red-600"
              onClick={onOpenReportModal}
            >
              <Flag className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reportar inmueble</span>
            </Button>
          )}
        </div>

        {(property.contact_phone || property.contact_email || property.contact_social) && (
          <div className="space-y-1.5 border-t border-border pt-3 text-sm">
            <h3 className="font-semibold text-foreground">Contacto directo</h3>
            {property.contact_phone && (
              <p className="flex items-center gap-2 text-muted">
                <Phone className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>{property.contact_phone}</span>
              </p>
            )}
            {property.contact_email && (
              <p className="flex items-center gap-2 break-all text-muted">
                <Mail className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>{property.contact_email}</span>
              </p>
            )}
            {property.contact_social && (
              <p className="flex items-center gap-2 break-all text-muted">
                <Link2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>{property.contact_social}</span>
              </p>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
