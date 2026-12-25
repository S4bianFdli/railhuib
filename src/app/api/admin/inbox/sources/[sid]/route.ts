import type { NextRequest } from "next/server";
import { patchSource } from "@/lib/inbox/admin";

export async function PATCH(r: NextRequest, ctx: { params: Promise<{ sid: string }> }) { return patchSource(r, (await ctx.params).sid); }
