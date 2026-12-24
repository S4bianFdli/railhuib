import type { NextRequest } from "next/server";
import { adminReports } from "@/lib/sensus/community";

export const GET = (r: NextRequest) => adminReports(r);
