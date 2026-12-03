"use client";
import { memo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, MapPin, Star } from "lucide-react";
import { isBogotaDiscountActive } from "@/lib/date/bogota";
import { getCurrentAuthUser } from "@/modules/auth/repository";
import {
  formatAdministrationSummary,
  formatParkingSummary,
  getAgeCategoryLabel,
} from "@/modules/properties/characteristics";
import { toggleSavedPropertyRecord } from "@/modules/properties/repository";
import type { Property } from "@/modules/properties/types";
import { useToast } from "@/components/ui/Toast";

const PropertyCard = memo(function PropertyCard({
  property,
  saved = false,
  priority = false,
  onSavedChange,
}: {
  property: Property;
  saved?: boolean;
  priority?: boolean;
  onSavedChange?: (propertyId: string, nextSaved: boolean) => void;
}) {
  const rawImages = property.property_images
    ?.map((i) => i.url?.trim())
    .filter((u): u is string => Boolean(u)) ?? [];
  const images = rawImages.length > 0 ? rawImages : ["/placeholder.svg"];
  const [idx, setIdx] = useState(0);
  const [failedUrls, setFailedUrls] = useState<Record<string, true>>({});
  const [hover, setHover] = useState(false);
  const [optimisticSaved, setOptimisticSaved] = useState<boolean | null>(null);
  const isSaved = optimisticSaved ?? saved;
  const timer = useRef<NodeJS.Timeout | null>(null);
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();

  const currentSrc = images[idx] ?? "/placeholder.svg";
  const resolvedSrc = failedUrls[currentSrc] ? "/placeholder.svg" : currentSrc;

  const startCarousel = () => {
    setHover(true);
    if (images.length <= 1) return;
    timer.current = setInterval(() => {
      setIdx((i) => (i + 1) % images.length);
    }, 900);
  };

  const stopCarousel = () => {
    setHover(false);
    if (timer.current) clearInterval(timer.current);
    setIdx(0);
  };

  const mutation = useMutation({
    mutationFn: (next: boolean) => toggleSavedPropertyRecord(property.id, next),
    onMutate: async (next) => {
      setOptimisticSaved(next);
      await qc.cancelQueries({ queryKey: ["savedIds"] });
      const prevSavedIds = qc.getQueryData<Set<string>>(["savedIds"]);
      if (prevSavedIds) {
        const updated = new Set(prevSavedIds);
        if (next) updated.add(property.id);
        else updated.delete(property.id);
        qc.setQueryData<Set<string>>(["savedIds"], updated);
      }
      return { prevSavedIds };
    },
    onError: (_err, _next, context) => {
      setOptimisticSaved(null);
      if (context?.prevSavedIds) {
        qc.setQueryData<Set<string>>(["savedIds"], context.prevSavedIds);
      }
      toast.show("No se pudo actualizar favoritos", "error");
    },
    onSuccess: (next) => {
      onSavedChange?.(property.id, next);
      toast.show(next ? "Guardado en favoritos" : "Eliminado de favoritos", "success");
    },
    onSettled: () => {
      setOptimisticSaved(null);
      void qc.invalidateQueries({ queryKey: ["savedIds"] });
      void qc.invalidateQueries({ queryKey: ["tenantSaved"] });
    },
  });

  const toggleSave = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (mutation.isPending) return;
    void getCurrentAuthUser().then((user) => {
      if (!user) {
        router.push("/login");
        return;
      }
      mutation.mutate(!isSaved);
    });
  };

  const priceLabel = `$${new Intl.NumberFormat("es-CO").format(property.price)}`;
  const periodLabel =
    property.price_period === "mes" ? "/mes" : property.price_period === "dia" ? "/día" : "/hora";
  const adminSummary = formatAdministrationSummary(property);
  const parkingSummary = formatParkingSummary(property);
  const ageLabel = getAgeCategoryLabel(property.property_age_category);
  const hasActiveDiscount = isBogotaDiscountActive(
    property.discount_percent,
    property.discount_until
  );

  return (
    <article
      className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-md"
      onMouseEnter={startCarousel}
      onMouseLeave={stopCarousel}
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-surface-secondary">
        <Link href={`/properties/${property.id}`} className="relative block h-full w-full" tabIndex={-1}>
          <Image
            src={resolvedSrc}
            alt={property.name}
            fill
            sizes="(max-width: 768px) 100vw, 33vw"
            priority={priority}
            onError={() => {
              if (currentSrc !== "/placeholder.svg") {
                setFailedUrls((prev) => (prev[currentSrc] ? prev : { ...prev, [currentSrc]: true }));
              }
            }}
            className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        </Link>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/45 to-transparent" />
        <span className="absolute bottom-2.5 left-2.5 rounded-full bg-black/65 px-2.5 py-0.5 text-[11px] font-medium capitalize text-white backdrop-blur-xs">
          {property.type}
        </span>
        {hasActiveDiscount && (
          <span className="absolute left-2.5 top-2.5 rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-bold text-white shadow-xs">
            -{property.discount_percent}%
          </span>
        )}
        <button
          type="button"
          onClick={toggleSave}
          aria-pressed={isSaved}
          aria-label={isSaved ? `Quitar ${property.name} de favoritos` : `Guardar ${property.name} en favoritos`}
          className="absolute right-2.5 top-2.5 rounded-full bg-card/90 p-2 shadow-sm backdrop-blur-xs transition-transform hover:scale-105 hover:bg-card"
        >
          <Star
            className={`h-4 w-4 ${isSaved ? "fill-amber-400 text-amber-400" : "text-muted"}`}
            aria-hidden="true"
          />
        </button>
        {images.length > 1 && hover && (
          <div className="absolute bottom-2.5 right-2.5 flex gap-1">
            {images.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 w-1.5 rounded-full ${i === idx ? "bg-white" : "bg-white/50"}`}
              />
            ))}
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="line-clamp-1 text-base font-semibold text-foreground transition-colors group-hover:text-primary sm:text-lg">
              <Link href={`/properties/${property.id}`} className="hover:underline">
                {property.name}
              </Link>
            </h3>
            <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate">{property.location}</span>
            </p>
          </div>
          <div className="shrink-0 text-right">
            <div className="whitespace-nowrap text-base font-bold tabular-nums text-primary-dark">
              {hasActiveDiscount && (
                <span className="mr-1 text-xs font-normal text-muted line-through">
                  ${new Intl.NumberFormat("es-CO").format(Math.round(property.price / (1 - property.discount_percent / 100)))}
                </span>
              )}
              {priceLabel}
              <span className="text-xs font-normal text-muted">{periodLabel}</span>
            </div>
            {adminSummary.shortBadge && (
              <p className="text-[11px] font-medium text-muted">{adminSummary.shortBadge}</p>
            )}
          </div>
        </div>
        {property.description && (
          <p className="mt-2 line-clamp-2 text-sm text-muted">{property.description}</p>
        )}
        <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-medium text-muted">
          <span className="rounded-lg border border-border bg-surface-secondary/70 px-2 py-0.5">
            {property.area_sqm} m²
          </span>
          {property.stratum != null && (
            <span className="rounded-lg border border-border bg-surface-secondary/70 px-2 py-0.5">
              Estrato {property.stratum}
            </span>
          )}
          {parkingSummary.shortLabel && (
            <span className="rounded-lg border border-border bg-surface-secondary/70 px-2 py-0.5">
              {parkingSummary.shortLabel}
            </span>
          )}
          {ageLabel && (
            <span className="rounded-lg border border-border bg-surface-secondary/70 px-2 py-0.5">
              {ageLabel}
            </span>
          )}
        </div>
        <div className="mt-auto flex items-center justify-between border-t border-border/70 pt-3.5">
          <span className="text-xs capitalize text-muted">{property.rental_type}</span>
          <Link
            href={`/properties/${property.id}`}
            className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
          >
            <span>Ver detalle</span>
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
});

export default PropertyCard;
