"use client";
import * as React from "react";
import { useId, useState } from "react";
import { cn } from "@/lib/utils";
import { Eye, EyeOff, X } from "lucide-react";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  success?: boolean;
  showPasswordToggle?: boolean;
  clearable?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, hint, error, success, id, type, showPasswordToggle, clearable, ...props }, ref) => {
    const reactId = useId();
    const inputId = id || (label ? `${label.toLowerCase().replace(/\s+/g, "-")}-${reactId}` : reactId);
    const errorId = `${inputId}-error`;
    const hintId = `${inputId}-hint`;
    const [show, setShow] = useState(false);
    const isPassword = type === "password";
    const actualType = isPassword && showPasswordToggle ? (show ? "text" : "password") : type;
    const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(" ") || undefined;

    return (
      <div className="flex flex-col gap-1.5">
        {label && (
          <label htmlFor={inputId} className="text-sm font-medium text-foreground">
            {label}
            {props.required && (
              <span className="ml-1 text-red-500" aria-hidden="true">
                *
              </span>
            )}
          </label>
        )}
        <div className="relative">
          <input
            ref={ref}
            id={inputId}
            type={actualType}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={cn(
              "min-h-[40px] w-full rounded-xl border border-border bg-input-bg px-3.5 py-2 text-sm text-foreground transition-colors outline-none placeholder:text-muted/70 focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60",
              error && "border-red-500 focus:border-red-500 focus:ring-red-500/20",
              !error && success && "border-primary/70",
              (showPasswordToggle || clearable) && "pr-10",
              className
            )}
            {...props}
          />
          {showPasswordToggle && isPassword && (
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              aria-label={show ? "Ocultar contraseña" : "Mostrar contraseña"}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
            >
              {show ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
            </button>
          )}
          {clearable && props.value && !showPasswordToggle && (
            <button
              type="button"
              onClick={() => props.onChange?.({ target: { value: "" } } as React.ChangeEvent<HTMLInputElement>)}
              aria-label="Limpiar campo"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        {hint && !error && (
          <span id={hintId} className="text-xs text-muted">
            {hint}
          </span>
        )}
        {error && (
          <span id={errorId} role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
            {error}
          </span>
        )}
      </div>
    );
  }
);
Input.displayName = "Input";
export default Input;
