import type { NextRequest } from "next/server";
import { createHandler, listHandler, RESOURCES } from "@/lib/railway/resources";

/** GET /api/formations?q=&limit=&offset= (publik) · POST (Admin). */
export const GET = (req: NextRequest) => listHandler(req, RESOURCES.formations);
export const POST = (req: NextRequest) => createHandler(req, RESOURCES.formations);
