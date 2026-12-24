import type { NextRequest } from "next/server";
import { listPhotos, registerPhoto } from "@/lib/sensus/photos";

type Ctx = { params: Promise<{ id: string }> };
export const GET = async (_r: NextRequest, c: Ctx) => listPhotos((await c.params).id);
export const POST = async (r: NextRequest, c: Ctx) => registerPhoto(r, (await c.params).id);
