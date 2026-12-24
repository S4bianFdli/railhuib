import type { NextRequest } from "next/server";
import { setPhotoVisible } from "@/lib/sensus/photos";

export const PATCH = async (r: NextRequest, c: { params: Promise<{ aid: string }> }) => setPhotoVisible(r, (await c.params).aid);
