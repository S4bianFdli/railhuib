import type { NextRequest } from "next/server";
import { adminPublications } from "@/lib/inbox/admin";

export const GET = (r: NextRequest) => adminPublications(r);
