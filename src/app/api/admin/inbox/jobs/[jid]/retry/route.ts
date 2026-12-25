import type { NextRequest } from "next/server";
import { adminRetryJob } from "@/lib/inbox/admin";

export async function POST(_r: NextRequest, ctx: { params: Promise<{ jid: string }> }) { return adminRetryJob((await ctx.params).jid); }
