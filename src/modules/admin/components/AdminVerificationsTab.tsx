"use client";
import { ExternalLink, ShieldCheck } from "lucide-react";
import { resolvePrivateFileUrl } from "@/lib/storage/private-files";
import type { AdminVerificationItem } from "@/modules/admin/types";
import { Badge } from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";

export default function AdminVerificationsTab({
  verifications,
  onOpenVerify,
}: {
  verifications: AdminVerificationItem[];
  onOpenVerify: (item: AdminVerificationItem) => void;
}) {
  const toast = useToast();

  if (verifications.length === 0) {
    return (
      <EmptyState
        title="Sin propietarios para verificar"
        message="Cuando existan propietarios registrados podrás revisar sus verificaciones aquí."
      />
    );
  }

  return (
    <div className="space-y-3">
      {verifications.map((item) => (
        <div
          key={item.user_id}
          className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs transition-colors hover:border-primary/30 sm:flex-row sm:items-center"
        >
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold text-foreground">{item.full_name || "Propietario"}</p>
              <Badge
                color={
                  item.status === "verificado"
                    ? "green"
                    : item.status === "rechazado"
                      ? "red"
                      : "yellow"
                }
              >
                {item.status}
              </Badge>
            </div>
            <p className="truncate text-xs text-muted">
              {item.email} · Correo: {item.email_verified ? "Verificado" : "No"} · Teléfono:{" "}
              {item.phone_verified ? "Verificado" : "No"} · Documento:{" "}
              {item.has_identity_doc ? "Adjunto" : "Sin adjunto"}
            </p>
            {item.notes && <p className="text-xs text-muted">Notas: {item.notes}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {item.has_identity_doc && item.identity_doc_url && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  void resolvePrivateFileUrl("identity-documents", item.identity_doc_url || "").then(
                    (url) => {
                      if (!url) {
                        toast.show("No se pudo generar la URL del documento", "error");
                        return;
                      }
                      window.open(url, "_blank", "noopener,noreferrer");
                    }
                  );
                }}
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ver documento</span>
              </Button>
            )}
            <Button type="button" size="sm" variant="secondary" onClick={() => onOpenVerify(item)}>
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Revisar</span>
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
