import { redirect } from "next/navigation";
import { getServerAuthContext } from "@/lib/auth/server-guard";
import { isDemoMode, isSupabaseConfigured } from "@/lib/config/env";
import ContractsList from "@/modules/contracts/components/ContractsList";
import { resolveContractsRouteForRole } from "@/modules/contracts/routes";

export default async function ContractsIndexPage() {
  if (!isSupabaseConfigured()) {
    if (isDemoMode()) {
      return (
        <div className="mx-auto max-w-4xl">
          <ContractsList />
        </div>
      );
    }
    redirect("/login?error=config");
  }

  const ctx = await getServerAuthContext();
  if (!ctx) {
    redirect("/login?next=/contracts");
  }
  if (ctx.profile.suspended_at) {
    await ctx.supabase.auth.signOut().catch(() => {});
    redirect("/login?error=suspended");
  }

  redirect(resolveContractsRouteForRole(ctx.profile.role));
}
