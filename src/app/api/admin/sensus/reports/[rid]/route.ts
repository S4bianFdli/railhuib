import type { NextRequest } from "next/server";
import { adminReportUpdate } from "@/lib/sensus/community";

export const PATCH = async (r: NextRequest, c: { params: Promise<{ rid: string }> }) => adminReportUpdate(r, (await c.params).rid);
