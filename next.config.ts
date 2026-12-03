import type { NextConfig } from "next";

function getSupabasePublicImagePatterns(): NonNullable<
  NonNullable<NextConfig["images"]>["remotePatterns"]
> {
  const hosts = new Set<string>();
  const primaryUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (primaryUrl) {
    try {
      const parsed = new URL(primaryUrl);
      if (parsed.protocol === "https:" && parsed.hostname) {
        hosts.add(parsed.hostname.toLowerCase());
      }
    } catch {
      // Ignorar URL inválida en tiempo de carga de config
    }
  }

  // Opcional para entornos con proyectos Supabase adicionales (lista separada por comas, sin comodines)
  const extraHosts = process.env.NEXT_PUBLIC_SUPABASE_IMAGE_HOSTS?.split(",") ?? [];
  for (const raw of extraHosts) {
    const host = raw.trim().toLowerCase();
    if (host && !host.includes("*") && /^[a-z0-9.-]+$/.test(host)) {
      hosts.add(host);
    }
  }

  return Array.from(hosts).map((hostname) => ({
    protocol: "https" as const,
    hostname,
    pathname: "/storage/v1/object/public/property-images/**",
  }));
}

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: ["192.168.56.1", "localhost"],
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "i.pravatar.cc" },
      ...getSupabasePublicImagePatterns(),
    ],
  },
  cacheComponents: false,
  partialPrefetching: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        condition: { not: "foreign" },
        as: "*.css",
      },
    },
  },
  webpack: (config) => {
    const patchCssRules = (rules: unknown[]) => {
      for (const item of rules) {
        if (!item || typeof item !== "object") continue;
        const rule = item as {
          oneOf?: unknown[];
          use?: unknown;
          test?: RegExp;
        };
        if (Array.isArray(rule.oneOf)) {
          patchCssRules(rule.oneOf);
        }
        if (
          Array.isArray(rule.use) &&
          rule.test instanceof RegExp &&
          rule.test.test("globals.css") &&
          !rule.test.test("globals.module.css")
        ) {
          rule.use.push({
            loader: "@tailwindcss/turbopack",
            options: {},
          });
        }
      }
    };
    if (Array.isArray(config.module?.rules)) {
      patchCssRules(config.module.rules);
    }
    return config;
  },
};

export default nextConfig;
