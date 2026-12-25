import type { NextRequest } from "next/server";
import { infoList } from "@/lib/inbox/admin";

export const GET = (r: NextRequest) => infoList(r);
