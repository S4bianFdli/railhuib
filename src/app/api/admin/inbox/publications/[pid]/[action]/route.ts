import type { NextRequest } from "next/server";
import { publicationAction } from "@/lib/inbox/admin";

export async function POST(r: NextRequest, ctx: { params: Promise<{ pid: string; action: string }> }) { const p = await ctx.params; return publicationAction(r, p.pid, p.action); }
