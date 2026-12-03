import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { registerHooks } from "node:module";

const rootDir = process.cwd();
const srcDir = path.join(rootDir, "src");

function resolveWithExtensions(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.js`,
    `${basePath}.mjs`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
    path.join(basePath, "index.js"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return {
        shortCircuit: true,
        url: "data:text/javascript,export {};",
      };
    }

    if (specifier === "next/headers") {
      const stub = `
        export async function cookies() {
          const store = Array.isArray(globalThis.__TEST_REQUEST_COOKIES__)
            ? globalThis.__TEST_REQUEST_COOKIES__
            : [];
          return {
            getAll() { return store.map((c) => ({ name: c.name, value: c.value })); },
            get(name) { return store.find((c) => c.name === name); },
            set(name, value) {
              const idx = store.findIndex((c) => c.name === name);
              if (idx >= 0) store[idx] = { name, value };
              else store.push({ name, value });
            },
          };
        }
        export async function headers() {
          return new Headers();
        }
      `;
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(stub)}`,
      };
    }

    if (specifier === "next/server" || specifier === "next/navigation") {
      return nextResolve(`${specifier}.js`, context);
    }

    if (specifier.startsWith("@/")) {
      const target = path.join(srcDir, specifier.slice(2));
      const resolvedUrl = resolveWithExtensions(target);
      if (resolvedUrl) {
        return { shortCircuit: true, url: resolvedUrl };
      }
    }

    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = path.dirname(new URL(context.parentURL).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
      const target = path.resolve(parentDir, specifier);
      const resolvedUrl = resolveWithExtensions(target);
      if (resolvedUrl) {
        return { shortCircuit: true, url: resolvedUrl };
      }
    }

    return nextResolve(specifier, context);
  },
});
