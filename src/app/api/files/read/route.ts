import { NextResponse } from "next/server";
import { body, failure, protect } from "@/lib/http";
import { fileReadSchema, readFile } from "@/lib/sandbox";
export const runtime = "nodejs";
export async function POST(request: Request) {
 const denied=protect(request); if(denied)return denied;
 try { const input=fileReadSchema.parse(await body(request)); return NextResponse.json({content:await readFile(input.workspace,input.path)}); }
 catch(error){return failure(error);}
}
