"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Calendar,
  CheckCircle,
  ClipboardList,
  Clock,
  FileSearch,
  FileText,
  Home,
  Key,
  MessageSquare,
  Plus,
  Wallet,
} from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fetchOwnerDashboardData } from "@/modules/analytics/service";
import Alert from "@/components/ui/Alert";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";
import { StatGridSkeleton } from "@/components/ui/Skeleton";
import StatCard, { type StatCardTone } from "@/components/ui/StatCard";
import Timeline from "@/components/ui/Timeline";

export default function OwnerDashboardPage() {
  const { data, isLoading } = useQuery({
    queryKey: ["ownerDashboard"],
    queryFn: fetchOwnerDashboardData,
  });

  const stats = data?.stats ?? {
    published: 0,
    rented: 0,
    available: 0,
    received: 0,
    pending: 0,
    activeContracts: 0,
    soon: 0,
  };
  const chartData = data?.chartData ?? [];
  const activity = data?.activity ?? [];

  const cards: Array<{
    label: string;
    value: number;
    sub: string;
    icon: typeof Home;
    tone: StatCardTone;
    href: string;
    highlight?: boolean;
  }> = [
    {
      label: "Propiedades publicadas",
      value: stats.published,
      sub: `${stats.available} disponibles ahora`,
      icon: Home,
      tone: "primary",
      href: "/owner/properties",
    },
    {
      label: "Propiedades alquiladas",
      value: stats.rented,
      sub: "Con arriendo vigente",
      icon: Key,
      tone: "success",
      href: "/owner/properties",
    },
    {
      label: "Solicitudes pendientes",
      value: stats.pending,
      sub: `${stats.received} recibidas en total`,
      icon: Clock,
      tone: stats.pending > 0 ? "warning" : "neutral",
      href: "/owner/requests",
      highlight: stats.pending > 0,
    },
    {
      label: "Contratos activos",
      value: stats.activeContracts,
      sub: stats.soon > 0 ? `${stats.soon} próximos a vencer` : "Sin vencimientos próximos",
      icon: FileText,
      tone: stats.soon > 0 ? "warning" : "info",
      href: "/owner/contracts",
      highlight: stats.soon > 0,
    },
  ];

  const secondaryMetrics = [
    { label: "Disponibles", value: stats.available, icon: CheckCircle, href: "/owner/properties" },
    { label: "Solicitudes totales", value: stats.received, icon: ClipboardList, href: "/owner/requests" },
    { label: "Por vencer", value: stats.soon, icon: AlertTriangle, href: "/owner/contracts" },
  ];

  const quickActions = [
    { href: "/owner/requests", label: "Revisar solicitudes", icon: ClipboardList },
    { href: "/owner/documents", label: "Documentación", icon: FileSearch },
    { href: "/owner/contracts", label: "Contratos y firmas", icon: FileText },
    { href: "/owner/finances", label: "Finanzas y pagos", icon: Wallet },
    { href: "/owner/calendar", label: "Visitas y calendario", icon: Calendar },
    { href: "/owner/messages", label: "Mensajes", icon: MessageSquare },
  ];

  const needsAttention = !isLoading && (stats.pending > 0 || stats.soon > 0);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Panel de propietario"
        title="Panel de control"
        subtitle="Supervisa tus propiedades, atiende solicitudes entrantes y controla contratos y pagos."
        actions={
          <Link
            href="/owner/properties/new-wizard"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-primary-btn px-4 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-primary-btn-hover"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Publicar inmueble</span>
          </Link>
        }
      />

      {needsAttention && (
        <Alert variant="warning" title="Tienes elementos que requieren atención">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {stats.pending > 0 && `${stats.pending} solicitud(es) pendientes de decisión. `}
              {stats.soon > 0 && `${stats.soon} contrato(s) próximos a vencer.`}
            </span>
            <div className="flex flex-wrap gap-2">
              {stats.pending > 0 && (
                <Link href="/owner/requests" className="font-semibold underline">
                  Atender solicitudes
                </Link>
              )}
              {stats.soon > 0 && (
                <Link href="/owner/contracts" className="font-semibold underline">
                  Ver contratos
                </Link>
              )}
            </div>
          </div>
        </Alert>
      )}

      {isLoading ? (
        <StatGridSkeleton count={4} columns="sm:grid-cols-2 lg:grid-cols-4" />
      ) : (
        <>
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {cards.map((c) => (
              <StatCard
                key={c.label}
                label={c.label}
                value={c.value}
                sub={c.sub}
                icon={c.icon}
                tone={c.tone}
                href={c.href}
                highlight={c.highlight}
              />
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {secondaryMetrics.map(({ label, value, icon: Icon, href }) => (
              <Link
                key={label}
                href={href}
                className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3 text-sm transition-colors hover:border-primary/40 hover:bg-surface-secondary/40"
              >
                <span className="flex items-center gap-2 font-medium text-muted">
                  <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                  {label}
                </span>
                <span className="text-base font-bold tabular-nums text-foreground">{value}</span>
              </Link>
            ))}
          </div>
        </>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-foreground">Solicitudes por estado</h2>
            <Link href="/owner/requests" className="text-xs font-medium text-primary hover:underline">
              Ver pipeline
            </Link>
          </CardHeader>
          <CardBody>
            {chartData.length === 0 ? (
              <EmptyState
                title="Sin solicitudes todavía"
                message="Cuando recibas solicitudes aparecerá aquí la distribución por estado."
              />
            ) : (
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="value" fill="#367C59" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-foreground">Actividad reciente</h2>
            <Link href="/notifications" className="text-xs font-medium text-primary hover:underline">
              Ver notificaciones
            </Link>
          </CardHeader>
          <CardBody>
            {activity.length === 0 ? (
              <EmptyState
                title="Sin actividad reciente"
                message="Las novedades de tus inmuebles, pagos y contratos aparecerán aquí."
              />
            ) : (
              <Timeline
                items={activity.map((a) => ({ title: a.title, message: a.message, at: a.created_at }))}
              />
            )}
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <h2 className="font-semibold text-foreground">Accesos rápidos de gestión</h2>
        </CardHeader>
        <CardBody>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {quickActions.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className="flex min-h-[44px] items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-primary-light/50 hover:text-primary-dark"
              >
                <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>{label}</span>
              </Link>
            ))}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
