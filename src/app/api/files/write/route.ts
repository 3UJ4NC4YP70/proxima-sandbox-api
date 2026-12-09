import { NextResponse } from "next/server";
import { body, failure, protect } from "@/lib/http";
import { fileWriteSchema, writeFile } from "@/lib/sandbox";
export const runtime = "nodejs";
export async function POST(request: Request) {
 const denied=protect(request); if(denied)return denied;
 try { const input=fileWriteSchema.parse(await body(request)); await writeFile(input.workspace,input.path,input.content); return NextResponse.json({ok:true}); }
 catch(error){return failure(error);}
}
