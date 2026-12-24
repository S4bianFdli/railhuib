import type { NextRequest } from "next/server";
import { report } from "@/lib/sensus/community";

export const POST = async (r: NextRequest, c: { params: Promise<{ id: string }> }) => report(r, (await c.params).id);
