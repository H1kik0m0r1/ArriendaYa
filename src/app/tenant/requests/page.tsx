"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { listTenantRequests } from "@/modules/rental-requests/repository";
import type { RentalRequest } from "@/modules/rental-requests/types";
import RequestsPipelineView from "@/components/requests/RequestsPipelineView";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";

export default function TenantRequestsPage() {
  const [requests, setRequests] = useState<RentalRequest[]>([]);
  const [filter, setFilter] = useState("");
  const [loadedFilter, setLoadedFilter] = useState<string | null>(null);
  const loading = loadedFilter !== filter;

  useEffect(() => {
    let active = true;
    const supabase = createClient();
    (async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) return;
        const data = await listTenantRequests(user.id, filter || undefined);
        if (active) setRequests(data);
      } finally {
        if (active) setLoadedFilter(filter);
      }
    })();
    return () => {
      active = false;
    };
  }, [filter]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Mis solicitudes"
        subtitle="Seguimiento por etapas (Filtro 1, Filtro 2 y estados finales) con fechas límite en tiempo real."
      />

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-20 animate-pulse rounded-xl border border-border bg-surface-secondary" />
          ))}
        </div>
      ) : requests.length === 0 ? (
        <EmptyState
          title="No tienes solicitudes"
          message={
            filter
              ? "No hay solicitudes que coincidan con el estado seleccionado."
              : "Cuando solicites una propiedad aparecerá aquí su seguimiento."
          }
          action={
            <Link
              href="/"
              className="inline-flex min-h-[40px] items-center rounded-lg bg-primary-btn px-4 py-2 text-sm font-medium text-white hover:bg-primary-btn-hover"
            >
              Explorar propiedades
            </Link>
          }
        />
      ) : (
        <RequestsPipelineView
          role="tenant"
          requests={requests}
          statusFilter={filter}
          onStatusFilterChange={setFilter}
        />
      )}
    </div>
  );
}
