import type { NextRequest } from "next/server";
import { createSource, listSources } from "@/lib/inbox/admin";

export const GET = (r: NextRequest) => listSources(r);
export const POST = (r: NextRequest) => createSource(r);
