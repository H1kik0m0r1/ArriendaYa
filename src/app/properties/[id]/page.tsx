"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { ArrowLeft, ExternalLink, MapPin } from "lucide-react";
import { isDemoMode } from "@/lib/config/env";
import { formatBogotaDate } from "@/lib/date/bogota";
import { toSafeVideoEmbedUrl } from "@/lib/utils";
import {
  formatAdministrationSummary,
  formatParkingSummary,
  getAgeCategoryLabel,
  getNearbyCategoryLabel,
} from "@/modules/properties/characteristics";
import { getCurrentAuthUser } from "@/modules/auth/repository";
import PropertyBookingSidebar from "@/modules/properties/components/PropertyBookingSidebar";
import PropertyGallery from "@/modules/properties/components/PropertyGallery";
import PropertyReviewsSection, {
  type LiveReview,
} from "@/modules/properties/components/PropertyReviewsSection";
import ReportPropertyModal from "@/modules/properties/components/ReportPropertyModal";
import ScheduleVisitModal from "@/modules/properties/components/ScheduleVisitModal";
import { getPropertyById, recordAuthenticatedPropertyView } from "@/modules/properties/repository";
import type { Property } from "@/modules/properties/types";
import type { ScheduleVisitValues } from "@/modules/visits/schemas";
import { schedulePropertyVisit } from "@/modules/visits/service";
import { Badge } from "@/components/ui/Badge";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";

const MapView = dynamic(() => import("@/components/property/MapView"), { ssr: false });

export default function PropertyDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const router = useRouter();
  const toast = useToast();
  const [property, setProperty] = useState<Property | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [visitOpen, setVisitOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reviews, setReviews] = useState<LiveReview[]>([]);
  const [averageRating, setAverageRating] = useState<number | null>(null);
  const [canReview, setCanReview] = useState(false);
  const [alreadyReviewed, setAlreadyReviewed] = useState(false);
  const loading = loadedId !== id;

  const loadLiveReviews = async (propertyId: string) => {
    if (isDemoMode()) return;
    const res = await fetch(`/api/reviews?propertyId=${encodeURIComponent(propertyId)}`);
    if (!res.ok) return;
    const json = (await res.json()) as {
      reviews?: LiveReview[];
      averageRating?: number | null;
      canReview?: boolean;
      alreadyReviewed?: boolean;
    };
    setReviews(json.reviews ?? []);
    setAverageRating(json.averageRating ?? null);
    setCanReview(Boolean(json.canReview));
    setAlreadyReviewed(Boolean(json.alreadyReviewed));
  };

  useEffect(() => {
    let active = true;
    void getPropertyById(id).then((res) => {
      if (!active) return;
      setProperty(res);
      setLoadedId(id);
      if (res) {
        void recordAuthenticatedPropertyView(res.id);
        if (isDemoMode() && res.reviews?.length) {
          setReviews(
            res.reviews.map((r, i) => ({
              id: `demo-${i}`,
              author_name: r.author,
              rating: r.rating,
              comment: r.comment,
              created_at: "",
            }))
          );
          const avg = res.reviews.reduce((sum, r) => sum + r.rating, 0) / res.reviews.length;
          setAverageRating(Number(avg.toFixed(1)));
        } else {
          void loadLiveReviews(res.id);
        }
      }
    });
    return () => {
      active = false;
    };
  }, [id]);

  const handleSubmitReview = async (rating: number, comment: string): Promise<boolean> => {
    if (!property) return false;
    const cleanComment = comment.trim();
    if (cleanComment.length < 5) {
      toast.show("Escribe al menos 5 caracteres en tu reseña", "error");
      return false;
    }
    const res = await fetch("/api/reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        propertyId: property.id,
        rating,
        comment: cleanComment,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      toast.show(json.error || "No se pudo publicar la reseña", "error");
      return false;
    }
    toast.show("Reseña publicada", "success");
    await loadLiveReviews(property.id);
    return true;
  };

  const handleOpenReportModal = async () => {
    if (!property) return;
    const user = await getCurrentAuthUser();
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/properties/${property.id}`)}`);
      return;
    }
    if (user.id === property.owner_id) {
      toast.show("No puedes reportar tu propia propiedad.", "error");
      return;
    }
    setReportOpen(true);
  };

  const handleScheduleVisit = async (values: ScheduleVisitValues): Promise<boolean> => {
    if (!property) return false;
    const res = await schedulePropertyVisit(property.id, property.owner_id, values);
    if (!res.ok) {
      if (res.error === "UNAUTHENTICATED") {
        router.push("/login");
        return false;
      }
      toast.show(res.error, "error");
      return false;
    }
    toast.show("Visita agendada. El propietario será notificado.", "success");
    setVisitOpen(false);
    return true;
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        <Skeleton className="h-14 w-72" />
        <Skeleton className="h-80 w-full rounded-2xl" />
        <div className="grid gap-6 md:grid-cols-[2fr_1fr]">
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </div>
    );
  }

  if (!property) {
    return (
      <EmptyState
        title="Propiedad no encontrada"
        message="Este inmueble no está disponible o el enlace no existe."
        action={
          <Link
            href="/"
            className="inline-flex min-h-[40px] items-center rounded-xl bg-primary-btn px-4 py-2 text-sm font-medium text-white hover:bg-primary-btn-hover"
          >
            Explorar catálogo
          </Link>
        }
      />
    );
  }

  const images = property.property_images?.length ? property.property_images.map((i) => i.url) : [];
  const adminSummary = formatAdministrationSummary(property);
  const parkingSummary = formatParkingSummary(property);
  const ageLabel =
    getAgeCategoryLabel(property.property_age_category) ||
    (property.condition === "nueva"
      ? "Para estrenar (ref. anterior)"
      : property.condition === "usada"
        ? "Usada (ref. anterior)"
        : "");
  const nearbyPlaces = Array.isArray(property.nearby_places) ? property.nearby_places : [];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        eyebrow={`${property.type} · ${property.rental_type}`}
        title={property.name}
        subtitle={property.address ? `${property.location} — ${property.address}` : property.location}
        actions={
          <Link
            href="/"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-1.5 text-sm font-medium text-foreground shadow-2xs transition-colors hover:border-primary/40 hover:bg-primary-light/50"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Volver al catálogo</span>
          </Link>
        }
      />

      <PropertyGallery images={images} propertyName={property.name} />

      <div className="grid gap-6 md:grid-cols-[1.85fr_1fr]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <h2 className="text-lg font-semibold text-foreground">Descripción y características</h2>
            </CardHeader>
            <CardBody className="space-y-4">
              {property.description && (
                <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">
                  {property.description}
                </p>
              )}
              <dl className="grid grid-cols-1 gap-3 border-t border-border pt-4 text-sm sm:grid-cols-2">
                <div><dt className="inline font-medium text-muted">Máx. personas:</dt> <dd className="inline">{property.max_people}</dd></div>
                <div><dt className="inline font-medium text-muted">Área:</dt> <dd className="inline">{property.area_sqm} m²</dd></div>
                <div><dt className="inline font-medium text-muted">Modalidad:</dt> <dd className="inline capitalize">{property.rental_type}</dd></div>
                <div>
                  <dt className="inline font-medium text-muted">Máx. tiempo:</dt>{" "}
                  <dd className="inline">{property.max_rental_days ? `${property.max_rental_days} días` : "Sin máximo"}</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-muted">Estrato:</dt>{" "}
                  <dd className="inline">{property.stratum != null ? `Estrato ${property.stratum}` : "No especificado"}</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-muted">Parqueadero:</dt>{" "}
                  <dd className="inline">{parkingSummary.detailLabel}</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-muted">Administración:</dt>{" "}
                  <dd className="inline">{adminSummary.detailLabel}</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-muted">Antigüedad (declarada):</dt>{" "}
                  <dd className="inline">
                    {ageLabel || "No especificada"}
                    {property.construction_year ? ` · Año ${property.construction_year}` : ""}
                    {property.approximate_age_years != null ? ` (~${property.approximate_age_years} años)` : ""}
                  </dd>
                </div>
                {property.furnished && <div><dt className="inline font-medium text-muted">Amoblado:</dt> <dd className="inline">{property.furnished}</dd></div>}
                {property.pets_allowed != null && (
                  <div><dt className="inline font-medium text-muted">Mascotas:</dt> <dd className="inline">{property.pets_allowed ? "Permitidas" : "No permitidas"}</dd></div>
                )}
                {property.floor_area && <div><dt className="inline font-medium text-muted">Área piso:</dt> <dd className="inline">{property.floor_area} m²</dd></div>}
                {property.available_from && (
                  <div>
                    <dt className="inline font-medium text-muted">Disponible desde:</dt>{" "}
                    <dd className="inline">{formatBogotaDate(property.available_from)}</dd>
                  </div>
                )}
              </dl>
              {ageLabel && (
                <p className="text-xs text-muted">
                  Nota: La clasificación de antigüedad y los años aproximados corresponden a información declarada por el propietario.
                </p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-primary" aria-hidden="true" />
                <h2 className="text-lg font-semibold text-foreground">Ubicación</h2>
              </div>
              {property.latitude && property.longitude && (
                <a
                  href={`https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=;${property.latitude},${property.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                >
                  <span>Cómo llegar</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </CardHeader>
            <CardBody className="space-y-2 p-3 sm:p-4">
              {property.address && <p className="text-sm text-muted">{property.address}</p>}
              <MapView latitude={property.latitude} longitude={property.longitude} />
            </CardBody>
          </Card>

          {(nearbyPlaces.length > 0 || property.nearby_centers) && (
            <Card>
              <CardHeader>
                <h2 className="text-lg font-semibold text-foreground">Cercanía a lugares de interés</h2>
                <p className="text-xs text-muted">
                  Información y distancias aproximadas declaradas por el propietario.
                </p>
              </CardHeader>
              <CardBody className="space-y-3">
                {nearbyPlaces.length > 0 && (
                  <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {nearbyPlaces.map((place, idx) => (
                      <li
                        key={`${place.category}-${place.name}-${idx}`}
                        className="flex flex-col gap-1 rounded-xl border border-border bg-surface-secondary/50 p-3 text-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <Badge color="blue">{getNearbyCategoryLabel(place.category)}</Badge>
                          {place.distance_value != null && place.distance_unit && (
                            <span className="text-xs font-medium text-muted">
                              ~{place.distance_value} {place.distance_unit}
                            </span>
                          )}
                        </div>
                        <p className="font-medium text-foreground">{place.name}</p>
                      </li>
                    ))}
                  </ul>
                )}
                {property.nearby_centers && (
                  <p className="text-sm text-muted">
                    <span className="font-medium text-foreground">Referencia adicional: </span>
                    {property.nearby_centers}
                  </p>
                )}
              </CardBody>
            </Card>
          )}

          {(property.renter_name || property.renter_type) && (
            <Card>
              <CardHeader>
                <h2 className="text-lg font-semibold text-foreground">Quién arrienda</h2>
              </CardHeader>
              <CardBody>
                <div className="flex items-center gap-3">
                  {property.renter_photo_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={property.renter_photo_url}
                      alt={property.renter_name || "Arrendador"}
                      className="h-12 w-12 rounded-full border border-border object-cover"
                    />
                  )}
                  <div>
                    <p className="font-medium text-foreground">{property.renter_name || "Arrendador"}</p>
                    <p className="text-sm text-muted">{property.renter_type}</p>
                  </div>
                </div>
              </CardBody>
            </Card>
          )}

          {(property.requires_cosigner || property.deposit_months) && (
            <Card>
              <CardHeader>
                <h2 className="text-lg font-semibold text-foreground">Requisitos del arrendador</h2>
              </CardHeader>
              <CardBody>
                <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
                  {property.requires_cosigner && <li>Requiere codeudor/fiador</li>}
                  {property.deposit_months && <li>Depósito: {property.deposit_months} mes(es)</li>}
                </ul>
              </CardBody>
            </Card>
          )}

          {(() => {
            const safeVideoEmbedUrl = toSafeVideoEmbedUrl(property.video_url);
            if (!safeVideoEmbedUrl) return null;
            return (
              <Card>
                <CardHeader>
                  <h2 className="text-lg font-semibold text-foreground">Video / Recorrido</h2>
                </CardHeader>
                <CardBody>
                  <div className="aspect-video overflow-hidden rounded-xl border border-border">
                    <iframe
                      src={safeVideoEmbedUrl}
                      title={`Recorrido en video de ${property.name}`}
                      className="h-full w-full"
                      sandbox="allow-scripts allow-same-origin allow-presentation"
                      referrerPolicy="strict-origin-when-cross-origin"
                      allowFullScreen
                    />
                  </div>
                </CardBody>
              </Card>
            );
          })()}

          <PropertyReviewsSection
            reviews={reviews}
            averageRating={averageRating}
            canReview={canReview}
            alreadyReviewed={alreadyReviewed}
            onSubmitReview={handleSubmitReview}
          />
        </div>

        <div>
          <PropertyBookingSidebar
            property={property}
            onOpenVisitModal={() => setVisitOpen(true)}
            onOpenReportModal={() => void handleOpenReportModal()}
          />
        </div>
      </div>

      <ScheduleVisitModal
        open={visitOpen}
        onClose={() => setVisitOpen(false)}
        onSubmitVisit={handleScheduleVisit}
      />

      <ReportPropertyModal
        open={reportOpen}
        propertyId={property.id}
        propertyName={property.name}
        onClose={() => setReportOpen(false)}
        onReported={() => {
          setReportOpen(false);
          toast.show("Reporte enviado correctamente. El equipo administrativo lo revisará.", "success");
        }}
      />
    </div>
  );
}
