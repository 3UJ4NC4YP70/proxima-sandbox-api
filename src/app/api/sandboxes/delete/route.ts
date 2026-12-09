import { NextResponse } from "next/server";
import { body, failure, protect } from "@/lib/http";
import { deleteWorkspace, workspaceSchema } from "@/lib/sandbox";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const denied = protect(request); if (denied) return denied;
  try { const { workspace } = workspaceSchema.parse(await body(request)); await deleteWorkspace(workspace); return NextResponse.json({ ok: true }); }
  catch (error) { return failure(error); }
}
