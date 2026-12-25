import type { NextRequest } from "next/server";
import { adminAction } from "@/lib/inbox/admin";

export async function POST(r: NextRequest, ctx: { params: Promise<{ id: string; action: string }> }) { const p = await ctx.params; return adminAction(r, p.id, p.action); }
