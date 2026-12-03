"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Calendar,
  Clock,
  FileCheck2,
  FileSearch,
  FileText,
  FileWarning,
  Heart,
  Home,
  Inbox,
  MessageSquare,
  Wallet,
} from "lucide-react";
import { fetchTenantDashboardData } from "@/modules/analytics/service";
import Alert from "@/components/ui/Alert";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";
import { StatGridSkeleton } from "@/components/ui/Skeleton";
import StatCard, { type StatCardTone } from "@/components/ui/StatCard";

export default function TenantDashboardPage() {
  const { data, isLoading } = useQuery({
    queryKey: ["tenantDashboard"],
    queryFn: fetchTenantDashboardData,
  });

  const stats = data?.stats ?? {
    total: 0,
    pending: 0,
    inReview: 0,
    active: 0,
    soon: 0,
    docsPending: 0,
  };
  const activity = data?.activity ?? [];

  const cards: Array<{
    label: string;
    value: number;
    sub: string;
    icon: typeof FileText;
    tone: StatCardTone;
    href: string;
    highlight?: boolean;
  }> = [
    {
      label: "Solicitudes realizadas",
      value: stats.total,
      sub: "Historial de postulaciones",
      icon: FileText,
      tone: "primary",
      href: "/tenant/requests",
    },
    {
      label: "Pendientes de respuesta",
      value: stats.pending,
      sub: "Esperando decisión del propietario",
      icon: Clock,
      tone: stats.pending > 0 ? "warning" : "neutral",
      href: "/tenant/requests",
    },
    {
      label: "En verificación documental",
      value: stats.inReview,
      sub: "Documentos en revisión",
      icon: FileSearch,
      tone: "info",
      href: "/tenant/requests",
    },
    {
      label: "Contratos activos",
      value: stats.active,
      sub: "Arriendos vigentes",
      icon: FileCheck2,
      tone: "success",
      href: "/tenant/contracts",
    },
    {
      label: "Contratos por vencer",
      value: stats.soon,
      sub: "Próximos 30 días",
      icon: FileWarning,
      tone: stats.soon > 0 ? "warning" : "neutral",
      href: "/tenant/contracts",
      highlight: stats.soon > 0,
    },
    {
      label: "Documentos pendientes",
      value: stats.docsPending,
      sub: "Acción requerida en solicitudes",
      icon: Inbox,
      tone: stats.docsPending > 0 ? "warning" : "neutral",
      href: "/tenant/requests",
      highlight: stats.docsPending > 0,
    },
  ];

  const quickLinks = [
    { href: "/", label: "Buscar inmuebles", icon: Home, primary: true },
    { href: "/tenant/requests", label: "Mis solicitudes", icon: FileText },
    { href: "/tenant/documents", label: "Mis documentos", icon: FileSearch },
    { href: "/tenant/contracts", label: "Mis contratos", icon: FileCheck2 },
    { href: "/tenant/finances", label: "Mis pagos", icon: Wallet },
    { href: "/tenant/calendar", label: "Visitas y calendario", icon: Calendar },
    { href: "/tenant/saved", label: "Favoritos", icon: Heart },
    { href: "/tenant/messages", label: "Mensajes", icon: MessageSquare },
  ];

  const needsAttention = !isLoading && (stats.docsPending > 0 || stats.soon > 0);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Panel de inquilino"
        title="Panel principal"
        subtitle="Sigue el estado de tus solicitudes, documentos, contratos y pagos desde un solo lugar."
        actions={
          <Link
            href="/"
            className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-primary-btn px-4 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-primary-btn-hover"
          >
            Explorar propiedades
          </Link>
        }
      />

      {needsAttention && (
        <Alert variant="warning" title="Acciones pendientes en tu cuenta">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {stats.docsPending > 0 && `Tienes ${stats.docsPending} documento(s) pendiente(s) por enviar o corregir. `}
              {stats.soon > 0 && `Tienes ${stats.soon} contrato(s) próximo(s) a vencer.`}
            </span>
            <Link href="/tenant/requests" className="font-semibold underline">
              Revisar solicitudes
            </Link>
          </div>
        </Alert>
      )}

      {isLoading ? (
        <StatGridSkeleton count={6} columns="sm:grid-cols-2 lg:grid-cols-3" />
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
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
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-foreground">Actividad reciente</h2>
            <Link href="/notifications" className="text-xs font-medium text-primary hover:underline">
              Ver todas
            </Link>
          </CardHeader>
          <CardBody>
            {activity.length === 0 ? (
              <EmptyState
                title="Sin actividad reciente"
                message="Cuando envíes solicitudes o recibas novedades aparecerán aquí."
              />
            ) : (
              <ol className="relative space-y-4 border-l border-border pl-4">
                {activity.map((a) => (
                  <li key={a.id} className="ml-2">
                    <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full bg-primary" />
                    <p className="text-sm font-medium text-foreground">{a.title}</p>
                    <p className="text-xs text-muted">{a.message}</p>
                  </li>
                ))}
              </ol>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="font-semibold text-foreground">Accesos rápidos</h2>
          </CardHeader>
          <CardBody>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {quickLinks.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href + item.label}
                    href={item.href}
                    className={`flex min-h-[44px] items-center gap-2.5 rounded-xl px-3.5 py-2 text-sm font-medium transition-colors ${
                      item.primary
                        ? "bg-primary-btn text-white shadow-xs hover:bg-primary-btn-hover"
                        : "border border-border bg-card text-foreground hover:border-primary/40 hover:bg-primary-light/50 hover:text-primary-dark"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
