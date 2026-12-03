import * as React from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

export type StatCardTone = "primary" | "success" | "warning" | "danger" | "info" | "neutral";

const TONE_ICON_CLASSES: Record<StatCardTone, string> = {
  primary: "bg-primary-light text-primary",
  success: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  warning: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  danger: "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300",
  info: "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300",
  neutral: "bg-surface-secondary text-foreground",
};

const TONE_VALUE_CLASSES: Record<StatCardTone, string> = {
  primary: "text-primary-dark",
  success: "text-emerald-700 dark:text-emerald-300",
  warning: "text-amber-700 dark:text-amber-300",
  danger: "text-red-700 dark:text-red-400",
  info: "text-blue-700 dark:text-blue-300",
  neutral: "text-foreground",
};

export function StatCard({
  label,
  value,
  sub,
  icon: Icon,
  tone = "primary",
  href,
  highlight = false,
  className,
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: StatCardTone;
  href?: string;
  highlight?: boolean;
  className?: string;
}) {
  const inner = (
    <div
      className={cn(
        "group relative flex h-full flex-col justify-between rounded-2xl border bg-card p-4 shadow-xs transition-all",
        highlight
          ? "border-amber-300 dark:border-amber-800/80"
          : "border-border",
        href && "hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md",
        className
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted">{label}</p>
          <p className={cn("mt-1.5 text-2xl font-bold tracking-tight tabular-nums sm:text-[1.7rem]", TONE_VALUE_CLASSES[tone])}>
            {value}
          </p>
        </div>
        <span
          className={cn(
            "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-transform group-hover:scale-105",
            TONE_ICON_CLASSES[tone]
          )}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
      </div>
      {(sub || href) && (
        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-muted">
          <span className="truncate">{sub || "Ver sección"}</span>
          {href && (
            <ArrowUpRight
              className="h-3.5 w-3.5 shrink-0 text-muted transition-colors group-hover:text-primary"
              aria-hidden="true"
            />
          )}
        </div>
      )}
    </div>
  );

  if (href) {
    return (
      <Link href={href} className="block h-full rounded-2xl focus-visible:outline-2">
        {inner}
      </Link>
    );
  }
  return inner;
}

export default StatCard;
