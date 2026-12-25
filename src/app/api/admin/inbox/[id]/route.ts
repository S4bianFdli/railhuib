import type { NextRequest } from "next/server";
import { adminGet } from "@/lib/inbox/admin";

export async function GET(_r: NextRequest, ctx: { params: Promise<{ id: string }> }) { return adminGet((await ctx.params).id); }
