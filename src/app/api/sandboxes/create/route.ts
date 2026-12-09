import { NextResponse } from "next/server";
import { body, failure, protect } from "@/lib/http";
import { createWorkspaceSchema, getWorkspace } from "@/lib/sandbox";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const denied = protect(request); if (denied) return denied;
  try {
    const { workspace } = createWorkspaceSchema.parse(await body(request));
    await getWorkspace(workspace, true);
    return NextResponse.json({ name: workspace, status: "running" });
  } catch (error) { return failure(error); }
}
