"use client";
import { Ban, Eye, UserCheck } from "lucide-react";
import type { AdminUserItem } from "@/modules/admin/types";
import Alert from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card, CardBody } from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import { ListSkeleton } from "@/components/ui/Skeleton";

export const ADMIN_ROLE_LABELS: Record<string, string> = {
  admin: "Administrador",
  owner: "Propietario",
  tenant: "Inquilino",
};

export default function AdminUsersTab({
  users,
  loading,
  error,
  q,
  roleFilter,
  statusFilter,
  onChangeQ,
  onChangeRole,
  onChangeStatus,
  onResetFilters,
  onViewDetail,
  onRequestSuspend,
  onRequestReactivate,
}: {
  users: AdminUserItem[];
  loading: boolean;
  error: string;
  q: string;
  roleFilter: string;
  statusFilter: string;
  onChangeQ: (value: string) => void;
  onChangeRole: (value: string) => void;
  onChangeStatus: (value: string) => void;
  onResetFilters: () => void;
  onViewDetail: (user: AdminUserItem) => void;
  onRequestSuspend: (user: AdminUserItem) => void;
  onRequestReactivate: (user: AdminUserItem) => void;
}) {
  const hasFilters = Boolean(q || roleFilter || statusFilter);

  return (
    <div className="space-y-4">
      <Card>
        <CardBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Input
              label="Buscar usuario"
              placeholder="Nombre, correo, teléfono o ID"
              value={q}
              onChange={(e) => onChangeQ(e.target.value)}
            />
            <Select
              label="Rol"
              value={roleFilter}
              onChange={(e) => onChangeRole(e.target.value)}
              options={[
                { value: "", label: "Todos los roles" },
                { value: "owner", label: "Propietario" },
                { value: "tenant", label: "Inquilino" },
                { value: "admin", label: "Administrador" },
              ]}
            />
            <Select
              label="Estado de cuenta"
              value={statusFilter}
              onChange={(e) => onChangeStatus(e.target.value)}
              options={[
                { value: "", label: "Todos" },
                { value: "active", label: "Activos" },
                { value: "suspended", label: "Suspendidos" },
              ]}
            />
          </div>
          {hasFilters && (
            <div className="flex justify-end">
              <Button type="button" size="sm" variant="ghost" onClick={onResetFilters}>
                Limpiar filtros
              </Button>
            </div>
          )}
        </CardBody>
      </Card>

      {loading ? (
        <ListSkeleton rows={4} rowHeight="h-20" />
      ) : error ? (
        <Alert variant="error">{error}</Alert>
      ) : users.length === 0 ? (
        <EmptyState
          title="No se encontraron usuarios"
          message="Ajusta los filtros de búsqueda o rol para visualizar cuentas."
          action={
            hasFilters ? (
              <Button type="button" size="sm" variant="secondary" onClick={onResetFilters}>
                Ver todos los usuarios
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-2.5">
          {users.map((u) => {
            const isSuspended = Boolean(u.suspended_at);
            return (
              <div
                key={u.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs transition-colors hover:border-primary/30 lg:flex-row lg:items-center"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-foreground">{u.full_name || "Sin nombre"}</p>
                    <Badge color={u.role === "admin" ? "blue" : u.role === "owner" ? "green" : "gray"}>
                      {ADMIN_ROLE_LABELS[u.role] || u.role}
                    </Badge>
                    <Badge color={isSuspended ? "red" : "green"}>
                      {isSuspended ? "Suspendido" : "Activo"}
                    </Badge>
                    {u.role === "owner" && u.verification_status && (
                      <Badge color={u.verification_status === "verificado" ? "green" : "yellow"}>
                        Verificación: {u.verification_status}
                      </Badge>
                    )}
                  </div>
                  <p className="truncate text-xs text-muted">
                    {u.email} {u.phone ? `· ${u.phone}` : ""} · Registro:{" "}
                    {new Date(u.created_at).toLocaleDateString("es-CO")} · {u.properties_count} inmuebles ·{" "}
                    {u.contracts_count} contratos
                  </p>
                  {isSuspended && u.suspended_reason && (
                    <p className="text-xs font-medium text-red-700 dark:text-red-400">
                      Motivo: {u.suspended_reason}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="secondary" onClick={() => onViewDetail(u)}>
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Detalle</span>
                  </Button>
                  {isSuspended ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() => onRequestReactivate(u)}
                    >
                      <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Reactivar</span>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() => onRequestSuspend(u)}
                    >
                      <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Suspender</span>
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
