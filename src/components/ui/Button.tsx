import * as React from "react";
import { cn } from "@/lib/utils";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

const variants: Record<Variant, string> = {
  primary:
    "bg-primary-btn text-white shadow-xs hover:bg-primary-btn-hover active:scale-[0.99]",
  secondary:
    "bg-card text-foreground border border-border shadow-2xs hover:border-primary/50 hover:bg-primary-light/50 hover:text-primary-dark active:scale-[0.99]",
  ghost:
    "bg-transparent text-primary hover:bg-primary/10 active:scale-[0.99]",
  danger:
    "bg-red-600 text-white shadow-xs hover:bg-red-700 active:scale-[0.99]",
};

const sizes: Record<Size, string> = {
  sm: "min-h-[34px] px-3 py-1.5 text-xs sm:text-sm",
  md: "min-h-[40px] px-4 py-2 text-sm",
  lg: "min-h-[46px] px-6 py-3 text-base",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", loading, children, disabled, ...props }, ref) => {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={cn(
          "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl font-medium transition-all disabled:cursor-not-allowed disabled:opacity-60",
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      >
        {loading && (
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-current/30 border-t-current"
          />
        )}
        {children}
      </button>
    );
  }
);
Button.displayName = "Button";
export default Button;
