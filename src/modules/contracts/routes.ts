import type { Role } from "@/lib/types";

export function resolveContractsRouteForRole(role: Role): string {
  if (role === "owner") return "/owner/contracts";
  if (role === "tenant") return "/tenant/contracts";
  return "/admin";
}
