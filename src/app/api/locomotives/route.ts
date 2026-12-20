import type { NextRequest } from "next/server";
import { createHandler, listHandler, RESOURCES } from "@/lib/railway/resources";

/** GET /api/locomotives?q=&limit=&offset= (publik) · POST (Admin). */
export const GET = (req: NextRequest) => listHandler(req, RESOURCES.locomotives);
export const POST = (req: NextRequest) => createHandler(req, RESOURCES.locomotives);
