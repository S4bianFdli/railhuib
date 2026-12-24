import type { NextRequest } from "next/server";
import { withdrawSubmission } from "@/lib/sensus/handlers";

export const POST = async (_r: NextRequest, ctx: { params: Promise<{ id: string }> }) => withdrawSubmission((await ctx.params).id);
