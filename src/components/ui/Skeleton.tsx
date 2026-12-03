import * as React from "react";
import { cn } from "@/lib/utils";

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-xl bg-surface-secondary", className)}
    />
  );
}

export function StatGridSkeleton({ count = 4, columns = "sm:grid-cols-2 lg:grid-cols-4" }: { count?: number; columns?: string }) {
  return (
    <div className={cn("grid gap-3.5", columns)} role="status" aria-label="Cargando indicadores">
      {Array.from({ length: count }).map((_, idx) => (
        <Skeleton key={idx} className="h-28 rounded-2xl border border-border/60" />
      ))}
    </div>
  );
}

export function ListSkeleton({ rows = 4, rowHeight = "h-16" }: { rows?: number; rowHeight?: string }) {
  return (
    <div className="space-y-2.5" role="status" aria-label="Cargando listado">
      {Array.from({ length: rows }).map((_, idx) => (
        <Skeleton key={idx} className={cn("w-full rounded-xl border border-border/50", rowHeight)} />
      ))}
    </div>
  );
}
