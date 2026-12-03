import * as React from "react";
import { cn } from "@/lib/utils";

const colors: Record<string, string> = {
  green:
    "border-primary/20 bg-primary-light text-primary-dark",
  gray:
    "border-border bg-surface-secondary text-foreground",
  red:
    "border-red-200/80 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/70 dark:text-red-200",
  yellow:
    "border-amber-200/80 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/70 dark:text-amber-200",
  blue:
    "border-blue-200/80 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/70 dark:text-blue-200",
};

export function Badge({
  className,
  color = "gray",
  children,
}: {
  className?: string;
  color?: keyof typeof colors;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-tight",
        colors[color],
        className
      )}
    >
      {children}
    </span>
  );
}
