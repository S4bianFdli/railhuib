import type { NextRequest } from "next/server";
import { createSubmission, listSubmissions } from "@/lib/sensus/handlers";

/** GET (publik: hanya diterima; ?mine=1 butuh login) · POST (login, Idempotency-Key). */
export const GET = (req: NextRequest) => listSubmissions(req);
export const POST = (req: NextRequest) => createSubmission(req);
