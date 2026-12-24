import type { NextRequest } from "next/server";
import { adminAct } from "@/lib/sensus/community";

export const POST = async (r: NextRequest, c: { params: Promise<{ id: string; action: string }> }) => {
  const { id, action } = await c.params;
  return adminAct(r, id, action);
};
