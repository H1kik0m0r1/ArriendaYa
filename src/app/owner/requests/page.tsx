"use client";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { listOwnerRequests } from "@/modules/rental-requests/repository";
import type { RentalRequest } from "@/modules/rental-requests/types";
import RequestsPipelineView from "@/components/requests/RequestsPipelineView";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";

export default function OwnerRequestsPage() {
  const [requests, setRequests] = useState<RentalRequest[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const supabase = createClient();
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        if (active) setLoading(false);
        return;
      }
      const data = await listOwnerRequests(user.id, filter || undefined);
      if (active) {
        setRequests(data);
        setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [filter]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Solicitudes recibidas"
        subtitle="Organizadas por Filtro 1, Filtro 2 (devoluciones primero) y estados finales."
      />

      {loading ? (
        <div className="space-y-3">
          <div className="h-20 animate-pulse rounded-2xl bg-surface-secondary" />
          <div className="h-20 animate-pulse rounded-2xl bg-surface-secondary" />
        </div>
      ) : requests.length === 0 ? (
        <EmptyState
          title="No hay solicitudes"
          message={filter ? "No hay solicitudes para el estado seleccionado." : "Aún no has recibido solicitudes para tus propiedades."}
        />
      ) : (
        <RequestsPipelineView
          role="owner"
          requests={requests}
          statusFilter={filter}
          onStatusFilterChange={setFilter}
        />
      )}
    </div>
  );
}
