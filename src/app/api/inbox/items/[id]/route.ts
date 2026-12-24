import type { NextRequest } from "next/server";
import { getItem, patchItem } from "@/lib/inbox/handlers";

type Ctx = { params: Promise<{ id: string }> };
export const GET = async (_r: NextRequest, c: Ctx) => getItem((await c.params).id);
export const PATCH = async (r: NextRequest, c: Ctx) => patchItem(r, (await c.params).id);
