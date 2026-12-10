import { NextResponse } from "next/server";
import { z } from "zod";
import { protect } from "@/lib/http";

export const runtime = "nodejs";
export const maxDuration = 180;

const requestSchema = z.object({
  language: z.enum(["python3", "javascript", "typescript", "go", "java", "cpp", "c", "bash", "php", "ruby", "csharp", "rust"]),
  code: z.string().min(1).max(1024 * 1024),
}).strict();

/** Server-side proxy: keeps the SandboxAPI key out of browser code. */
export async function POST(request: Request) {
  const denied = protect(request);
  if (denied) return denied;

  const apiKey = process.env.SANDBOX_API || process.env.SANDBOXAPI_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: { code: "sandbox_not_configured", message: "Set SANDBOX_API to your SandboxAPI key." } }, { status: 503 });
  }

  let input: z.infer<typeof requestSchema>;
  try {
    input = requestSchema.parse(await request.json());
  } catch (error) {
    const message = error instanceof z.ZodError ? error.issues.map((issue) => issue.message).join("; ") : "Invalid JSON request body.";
    return NextResponse.json({ error: { code: "validation_error", message } }, { status: 400 });
  }

  try {
    const response = await fetch("https://api.sandboxapi.dev/v1/execute", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(input),
      cache: "no-store",
      signal: request.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      // Do not relay provider internals or credentials to API callers.
      return NextResponse.json({ error: { code: "sandbox_provider_error", message: "SandboxAPI could not execute this request." } }, { status: response.status >= 400 && response.status < 600 ? response.status : 502 });
    }
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("[sandboxapi] upstream request failed", error);
    return NextResponse.json({ error: { code: "sandbox_provider_unavailable", message: "Could not reach SandboxAPI." } }, { status: 502 });
  }
}
