import { NextResponse } from "next/server";
import { body, failure, protect } from "@/lib/http";
import { commandSchema, execute } from "@/lib/sandbox";
export const runtime = "nodejs";
export const maxDuration = 300;
export async function POST(request: Request) {
  const denied = protect(request); if (denied) return denied;
  try { const input = commandSchema.parse(await body(request)); return NextResponse.json({ provider: "vercel", result: await execute(input) }); }
  catch (error) { return failure(error); }
}
