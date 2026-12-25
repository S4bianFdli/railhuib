import type { NextRequest } from "next/server";
import { adminList } from "@/lib/inbox/admin";

export const GET = (r: NextRequest) => adminList(r);
