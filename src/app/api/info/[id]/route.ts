import type { NextRequest } from "next/server";
import { infoGet } from "@/lib/inbox/admin";

export async function GET(_r: NextRequest, ctx: { params: Promise<{ id: string }> }) { return infoGet((await ctx.params).id); }
