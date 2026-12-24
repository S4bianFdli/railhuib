import type { NextRequest } from "next/server";
import { resubmitItem } from "@/lib/inbox/handlers";

export const POST = async (_r: NextRequest, c: { params: Promise<{ id: string }> }) => resubmitItem((await c.params).id);
