import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

function verifyCronSecret(request: Request, expectedSecret: string): boolean {
  const authHeader = request.headers.get("authorization") || "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const headerToken = request.headers.get("x-cron-secret")?.trim() || "";
  const provided = bearerToken || headerToken;
  if (!provided) return false;

  const expectedBuf = Buffer.from(expectedSecret, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

async function handleDeadlinesCron(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    console.error("[cron/deadlines] CRON_SECRET no configurado en el servidor.");
    return NextResponse.json(
      { error: "Cron no configurado en el servidor" },
      { status: 503 }
    );
  }

  if (!verifyCronSecret(request, cronSecret)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const admin = createAdminClient();
  if (!admin) {
    console.error("[cron/deadlines] SUPABASE_SERVICE_ROLE_KEY no configurado.");
    return NextResponse.json(
      { error: "Servicio administrativo no disponible" },
      { status: 503 }
    );
  }

  const { data, error } = await admin.rpc("process_request_deadlines");
  if (error) {
    console.error("[cron/deadlines] Error ejecutando process_request_deadlines:", error.message);
    return NextResponse.json(
      { error: "Error procesando vencimientos de solicitudes" },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, result: data ?? null });
}

export async function GET(request: Request) {
  return handleDeadlinesCron(request);
}

export async function POST(request: Request) {
  return handleDeadlinesCron(request);
}
