"use client";
import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { listPublishedPropertyCoordinates } from "@/modules/properties/repository";
import { useToast } from "@/components/ui/Toast";

const NEARBY_SEEN_KEY = "arriendaya_nearby_seen";

function readSeenIds(): string[] {
  try {
    const raw = localStorage.getItem(NEARBY_SEEN_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function writeSeenIds(ids: string[]): void {
  try {
    localStorage.setItem(NEARBY_SEEN_KEY, JSON.stringify(ids));
  } catch {
    // Ignorar errores de cuota o almacenamiento bloqueado
  }
}

export default function NearbyChecker() {
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const hasCheckedRef = useRef(false);

  useEffect(() => {
    if (hasCheckedRef.current) return;
    if (pathname !== "/" && pathname !== "/properties") return;
    if (typeof navigator === "undefined" || !navigator.geolocation) return;

    hasCheckedRef.current = true;
    let active = true;

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        if (!active) return;
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        try {
          const coordsList = await listPublishedPropertyCoordinates();
          if (!active) return;
          const seen = readSeenIds();
          const newSeen = [...seen];

          for (const p of coordsList) {
            if (!p.latitude || !p.longitude) continue;
            const R = 6371;
            const dLat = ((p.latitude - lat) * Math.PI) / 180;
            const dLon = ((p.longitude - lng) * Math.PI) / 180;
            const a =
              Math.sin(dLat / 2) ** 2 +
              Math.cos((lat * Math.PI) / 180) *
                Math.cos((p.latitude * Math.PI) / 180) *
                Math.sin(dLon / 2) ** 2;
            const dist = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
            if (dist <= 10 && !seen.includes(p.id)) {
              toast.show(`Nueva propiedad disponible cerca de ti: ${p.name}`, "info", {
                label: "Ver",
                onClick: () => router.push(`/properties/${p.id}`),
              });
              newSeen.push(p.id);
            }
          }
          writeSeenIds(newSeen);
        } catch {
          // Evitar errores no controlados si falla la consulta de coordenadas
        }
      },
      () => {}
    );

    return () => {
      active = false;
    };
  }, [pathname, router, toast]);

  return null;
}
