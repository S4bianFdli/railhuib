import type { NextRequest } from "next/server";
import { createHandler, listHandler, RESOURCES } from "@/lib/railway/resources";

/** GET /api/liveries?q=&limit=&offset= (publik) · POST (Admin). */
export const GET = (req: NextRequest) => listHandler(req, RESOURCES.liveries);
export const POST = (req: NextRequest) => createHandler(req, RESOURCES.liveries);
