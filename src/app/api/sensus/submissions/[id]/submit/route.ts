import type { NextRequest } from "next/server";
import { submitSubmission } from "@/lib/sensus/handlers";

export const POST = async (_r: NextRequest, ctx: { params: Promise<{ id: string }> }) => submitSubmission((await ctx.params).id);
