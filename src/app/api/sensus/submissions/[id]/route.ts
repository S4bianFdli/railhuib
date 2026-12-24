import type { NextRequest } from "next/server";
import { getSubmission, patchSubmission } from "@/lib/sensus/handlers";

export const GET = async (_r: NextRequest, ctx: { params: Promise<{ id: string }> }) => getSubmission((await ctx.params).id);
export const PATCH = async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => patchSubmission(req, (await ctx.params).id);
