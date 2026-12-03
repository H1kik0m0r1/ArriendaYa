"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  Building2,
  ChevronDown,
  LayoutDashboard,
  LogOut,
  Monitor,
  Moon,
  Settings,
  Sun,
  User,
} from "lucide-react";
import { isDemoMode } from "@/lib/config/env";
import { createClient } from "@/lib/supabase/client";
import { logoutSession, resolveHomeRouteForRole } from "@/modules/auth/service";
import { useSessionProfile } from "@/modules/auth/useSessionProfile";
import { countUnreadNotifications } from "@/modules/notifications/repository";
import {
  createUnreadRealtimeTracker,
  emitUnreadNotificationsChanged,
  subscribeUnreadNotificationsChanged,
} from "@/modules/notifications/unread-sync";
import {
  getLargeTextPreference,
  getThemePreference,
  setLargeTextPreference,
  setThemePreference,
  subscribeAccessibilityPreferences,
  syncAllAccessibilityPreferences,
  type ThemePreference,
} from "@/modules/shared/preferences";
import { Badge } from "@/components/ui/Badge";

const ROLE_TEXT: Record<string, string> = {
  owner: "Propietario",
  tenant: "Inquilino",
  admin: "Admin",
};

const THEME_LABELS: Record<ThemePreference, string> = {
  system: "Tema del sistema",
  light: "Modo claro",
  dark: "Modo oscuro",
};

export default function Header() {
  const { profile, loading, clearProfile } = useSessionProfile();
  const [large, setLarge] = useState(false);
  const [theme, setTheme] = useState<ThemePreference>("system");
  const [unreadCount, setUnreadCount] = useState(0);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    syncAllAccessibilityPreferences();
    const syncState = () => {
      setLarge(getLargeTextPreference());
      setTheme(getThemePreference());
    };
    const timer = setTimeout(syncState, 0);
    const unsub = subscribeAccessibilityPreferences(syncState);
    return () => {
      clearTimeout(timer);
      unsub();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const userId = profile?.id ?? null;
    const tracker = createUnreadRealtimeTracker(0);

    const refreshCount = async () => {
      if (!userId) {
        if (active) setUnreadCount(tracker.reconcile(0));
        return;
      }
      const c = await countUnreadNotifications(userId).catch(() => null);
      if (active && c !== null) {
        setUnreadCount(tracker.reconcile(c));
      }
    };

    void refreshCount();

    const unsubLocal = subscribeUnreadNotificationsChanged((detail) => {
      if (!active || !userId) return;
      if (typeof detail.count === "number" || typeof detail.delta === "number") {
        setUnreadCount(tracker.applyLocalDetail(detail));
      } else {
        void refreshCount();
      }
    });

    const onWindowFocus = () => {
      if (document.visibilityState === "visible") {
        void refreshCount();
      }
    };
    window.addEventListener("focus", onWindowFocus);
    document.addEventListener("visibilitychange", onWindowFocus);

    // Suscripcion Realtime (con limpieza garantizada al desmontar o cambiar de usuario)
    let realtimeChannel: ReturnType<ReturnType<typeof createClient>["channel"]> | null = null;
    let supabaseClient: ReturnType<typeof createClient> | null = null;
    if (userId && !isDemoMode()) {
      try {
        supabaseClient = createClient();
        if (typeof supabaseClient.channel === "function") {
          realtimeChannel = supabaseClient
            .channel(`notifications-unread-${userId}`)
            .on(
              "postgres_changes",
              {
                event: "*",
                schema: "public",
                table: "notifications",
                filter: `user_id=eq.${userId}`,
              },
              (payload: {
                eventType?: string;
                new?: { id?: string; read?: boolean } | null;
                old?: { id?: string; read?: boolean } | null;
              }) => {
                if (!active) return;
                const eventType = payload.eventType as "INSERT" | "UPDATE" | "DELETE";
                const nextCount = tracker.applyEvent({
                  eventType,
                  newRow: payload.new ?? null,
                  oldRow: payload.old ?? null,
                });
                setUnreadCount(nextCount);
              }
            )
            .subscribe((status: string) => {
              if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
                void refreshCount();
              }
            });
        }
      } catch {
        realtimeChannel = null;
      }
    }

    // Estrategia de recuperacion cuando Realtime no esta disponible o en modo demo
    const interval = setInterval(() => void refreshCount(), 30000);

    return () => {
      active = false;
      clearInterval(interval);
      unsubLocal();
      window.removeEventListener("focus", onWindowFocus);
      document.removeEventListener("visibilitychange", onWindowFocus);
      if (supabaseClient && realtimeChannel && typeof supabaseClient.removeChannel === "function") {
        void supabaseClient.removeChannel(realtimeChannel);
      }
    };
  }, [profile?.id]);

  // Refrescar contador al navegar entre paginas manteniendo sincronizado el rastreador
  useEffect(() => {
    let active = true;
    const userId = profile?.id;
    if (!userId) return;
    void countUnreadNotifications(userId)
      .then((c) => {
        if (active) emitUnreadNotificationsChanged({ count: c });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pathname, profile?.id]);

  useEffect(() => {
    if (!userMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setUserMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [userMenuOpen]);

  const toggleLarge = () => {
    const next = !large;
    setLarge(next);
    setLargeTextPreference(next);
  };

  const cycleTheme = () => {
    const next: ThemePreference =
      theme === "system" ? "light" : theme === "light" ? "dark" : "system";
    setTheme(next);
    setThemePreference(next);
  };

  const logout = async () => {
    setUserMenuOpen(false);
    await logoutSession();
    clearProfile();
    setUnreadCount(0);
    router.push("/");
    router.refresh();
  };

  const panelHref = profile ? resolveHomeRouteForRole(profile.role) : "/";

  const navLinkClass = (href: string) => {
    const active =
      href === "/"
        ? pathname === "/" || pathname === "/properties"
        : pathname === href || pathname.startsWith(`${href}/`);
    return `rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
      active
        ? "bg-primary-light/80 font-semibold text-primary-dark"
        : "text-foreground/85 hover:bg-primary/10 hover:text-primary"
    }`;
  };

  return (
    <header className="sticky top-0 z-40 border-b border-border/80 bg-menu-bg/95 shadow-2xs backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
        <Link
          href="/"
          className="group flex shrink-0 items-center gap-1.5 rounded-xl py-0.5 text-base font-bold tracking-tight text-foreground sm:gap-2 sm:text-xl"
        >
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-primary-btn text-white shadow-xs transition-transform group-hover:scale-105 sm:h-8 sm:w-8 sm:rounded-xl">
            <Building2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
          </span>
          <span className="text-primary">ArriendaYa</span>
        </Link>
        <nav aria-label="Navegación principal" className="hidden items-center gap-1.5 md:flex">
          <Link
            href="/"
            aria-current={pathname === "/" ? "page" : undefined}
            className={navLinkClass("/")}
          >
            Explorar
          </Link>
          {profile?.role === "owner" && (
            <>
              <Link
                href="/owner/dashboard"
                aria-current={pathname === "/owner/dashboard" ? "page" : undefined}
                className={navLinkClass("/owner/dashboard")}
              >
                Mi panel
              </Link>
              <Link
                href="/owner/properties"
                aria-current={pathname.startsWith("/owner/properties") ? "page" : undefined}
                className={navLinkClass("/owner/properties")}
              >
                Mis propiedades
              </Link>
              <Link
                href="/owner/requests"
                aria-current={pathname.startsWith("/owner/requests") ? "page" : undefined}
                className={navLinkClass("/owner/requests")}
              >
                Solicitudes
              </Link>
            </>
          )}
          {profile?.role === "tenant" && (
            <>
              <Link
                href="/tenant/dashboard"
                aria-current={pathname === "/tenant/dashboard" ? "page" : undefined}
                className={navLinkClass("/tenant/dashboard")}
              >
                Mi panel
              </Link>
              <Link
                href="/tenant/requests"
                aria-current={pathname.startsWith("/tenant/requests") ? "page" : undefined}
                className={navLinkClass("/tenant/requests")}
              >
                Solicitudes
              </Link>
              <Link
                href="/tenant/saved"
                aria-current={pathname.startsWith("/tenant/saved") ? "page" : undefined}
                className={navLinkClass("/tenant/saved")}
              >
                Favoritos
              </Link>
            </>
          )}
          {profile?.role === "admin" && (
            <>
              <Link
                href="/admin"
                aria-current={pathname === "/admin" ? "page" : undefined}
                className={navLinkClass("/admin")}
              >
                Administración
              </Link>
              <Link
                href="/admin/users"
                aria-current={pathname.startsWith("/admin/users") ? "page" : undefined}
                className={navLinkClass("/admin/users")}
              >
                Usuarios
              </Link>
              <Link
                href="/admin/properties"
                aria-current={pathname.startsWith("/admin/properties") ? "page" : undefined}
                className={navLinkClass("/admin/properties")}
              >
                Inmuebles
              </Link>
            </>
          )}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={cycleTheme}
            aria-label={`Cambiar apariencia (${THEME_LABELS[theme]})`}
            title={THEME_LABELS[theme]}
            className="rounded-lg border border-border p-1.5 text-foreground hover:bg-primary/10"
          >
            {theme === "dark" ? (
              <Moon className="h-4 w-4" aria-hidden="true" />
            ) : theme === "light" ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Monitor className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={toggleLarge}
            aria-pressed={large}
            aria-label={large ? "Restaurar tamaño de letra normal" : "Agrandar letras"}
            className="rounded-lg border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-primary/10 sm:px-2.5 sm:py-1.5"
            title="Cambiar tamaño de letra"
          >
            Aa{large ? "+" : ""}
          </button>

          {loading ? null : profile ? (
            <>
              <Link
                href="/notifications"
                aria-label={`Notificaciones (${unreadCount} sin leer)`}
                className="relative rounded-lg border border-border p-1.5 text-foreground hover:bg-primary/10"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-primary-btn px-1 text-[10px] font-bold text-white">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </Link>

              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((v) => !v)}
                  aria-expanded={userMenuOpen}
                  aria-haspopup="menu"
                  className="flex items-center gap-2 rounded-xl border border-border bg-menu-bg px-2.5 py-1.5 text-sm font-medium text-foreground hover:bg-primary/10"
                >
                  <User className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span className="max-w-[110px] truncate sm:max-w-[160px]">
                    {profile.full_name || "Perfil"}
                  </span>
                  <Badge color="green" className="hidden sm:inline-flex">
                    {ROLE_TEXT[profile.role] || profile.role}
                  </Badge>
                  <ChevronDown className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                </button>

                {userMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-60 overflow-hidden rounded-2xl border border-border bg-menu-bg py-1.5 text-foreground shadow-xl"
                  >
                    <div className="border-b border-border/80 px-4 py-2.5">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {profile.full_name || "Usuario"}
                      </p>
                      <p className="truncate text-xs text-muted">
                        Cuenta de {ROLE_TEXT[profile.role] || profile.role}
                      </p>
                    </div>
                    <Link
                      role="menuitem"
                      href={panelHref}
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2 px-4 py-2 text-sm text-foreground hover:bg-primary/10"
                    >
                      <LayoutDashboard className="h-4 w-4 text-primary" />
                      Mi panel
                    </Link>
                    <Link
                      role="menuitem"
                      href="/profile"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2 px-4 py-2 text-sm text-foreground hover:bg-primary/10"
                    >
                      <User className="h-4 w-4 text-primary" />
                      Mi perfil
                    </Link>
                    <Link
                      role="menuitem"
                      href="/notifications"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center justify-between gap-2 px-4 py-2 text-sm text-foreground hover:bg-primary/10"
                    >
                      <span className="flex items-center gap-2">
                        <Bell className="h-4 w-4 text-primary" />
                        Notificaciones
                      </span>
                      {unreadCount > 0 && <Badge color="green">{unreadCount}</Badge>}
                    </Link>
                    <Link
                      role="menuitem"
                      href="/settings"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2 px-4 py-2 text-sm text-foreground hover:bg-primary/10"
                    >
                      <Settings className="h-4 w-4 text-primary" />
                      Configuración
                    </Link>
                    <div className="my-1 border-t border-border" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void logout()}
                      className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-red-700 hover:bg-red-500/10 dark:text-red-400"
                    >
                      <LogOut className="h-4 w-4" />
                      Cerrar sesión
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <Link
                href="/settings"
                aria-label="Configuración"
                className="hidden rounded-lg p-1.5 text-muted hover:bg-primary/10 hover:text-primary sm:inline-flex"
              >
                <Settings className="h-4 w-4" />
              </Link>
              <Link
                href="/login"
                className="inline-flex min-h-[34px] items-center justify-center rounded-lg px-2 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-primary/10 sm:px-3 sm:text-sm"
              >
                Entrar
              </Link>
              <Link
                href="/register"
                className="inline-flex min-h-[34px] items-center justify-center rounded-lg bg-primary-btn px-2 py-1.5 text-xs font-medium text-white transition-colors hover:bg-primary-btn-hover sm:px-3 sm:text-sm"
              >
                Registrarse
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
