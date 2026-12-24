import type { NextRequest } from "next/server";
import { assess, assessmentSummary } from "@/lib/sensus/community";

type Ctx = { params: Promise<{ id: string }> };
export const GET = async (_r: NextRequest, c: Ctx) => assessmentSummary((await c.params).id);
export const POST = async (r: NextRequest, c: Ctx) => assess(r, (await c.params).id);
