import type { NextRequest } from "next/server";
import { adminQueue } from "@/lib/sensus/community";

export const GET = (r: NextRequest) => adminQueue(r);
