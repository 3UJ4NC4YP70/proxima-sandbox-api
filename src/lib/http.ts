import { NextResponse } from "next/server";
import { authorized } from "@/lib/sandbox";

export function protect(request: Request): NextResponse | null {
  if (!process.env.SANDBOX_API_SECRET) return NextResponse.json({ error: { message: "Sandbox API secret is not configured." } }, { status: 503 });
  if (!authorized(request)) return NextResponse.json({ error: { message: "Unauthorized." } }, { status: 401 });
  return null;
}

export function failure(error: unknown) {
  console.error("[sandbox-api] operation failed", error);
  const message = error instanceof Error ? error.message : "Sandbox operation failed.";
  const status = /invalid|path|workspace|must|allowed/i.test(message) ? 400 : 502;
  return NextResponse.json({ error: { message: status === 400 ? message : "Sandbox provider operation failed." } }, { status });
}

export async function body(request: Request): Promise<unknown> {
  try { return await request.json(); } catch { throw new Error("Invalid JSON request body."); }
}
