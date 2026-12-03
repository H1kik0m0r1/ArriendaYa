import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import Header from "@/components/layout/Header";
import ReminderChecker from "@/components/layout/ReminderChecker";
import OnboardingTour from "@/components/layout/OnboardingTour";
import ErrorBoundary from "@/components/ErrorBoundary";
import BottomNav from "@/components/layout/BottomNav";
import NearbyChecker from "@/components/layout/NearbyChecker";
import QueryProvider from "@/components/providers/QueryProvider";
import ThemeSync from "@/components/providers/ThemeSync";
import { ToastProvider } from "@/components/ui/Toast";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "ArriendaYa",
  description: "Plataforma de arriendo de inmuebles",
};

const THEME_INIT_SCRIPT = `(function(){try{var r=document.documentElement;var l=localStorage.getItem('arriendaya_large_text')==='1';r.style.fontSize=l?'18px':'16px';var raw=localStorage.getItem('arriendaya_theme');var p=(raw==='light'||raw==='dark'||raw==='system')?raw:'system';var d=p==='dark'||(p==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);var t=d?'dark':'light';r.setAttribute('data-theme',t);r.setAttribute('data-theme-preference',p);r.style.colorScheme=t;var c=localStorage.getItem('arriendaya_contrast')==='high'?'high':'normal';r.setAttribute('data-contrast',c);}catch(e){}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-xl focus:bg-primary-btn focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
        >
          Saltar al contenido principal
        </a>
        <ThemeSync />
        <Header />
        <QueryProvider>
          <ToastProvider>
            <ReminderChecker />
            <OnboardingTour />
            <ErrorBoundary>
              <main id="main-content" className="mx-auto max-w-6xl px-4 py-6 pb-24 md:pb-8">
                {children}
              </main>
            </ErrorBoundary>
            <BottomNav />
            <NearbyChecker />
          </ToastProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
