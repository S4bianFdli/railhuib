import type { NextRequest } from "next/server";
import { deleteAttachment, registerAttachment } from "@/lib/inbox/handlers";

type Ctx = { params: Promise<{ id: string }> };
export const POST = async (r: NextRequest, c: Ctx) => registerAttachment(r, (await c.params).id);
export const DELETE = async (r: NextRequest, c: Ctx) => deleteAttachment((await c.params).id, r.nextUrl.searchParams.get("attachmentId") ?? "");
