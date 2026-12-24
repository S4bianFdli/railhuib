import type { NextRequest } from "next/server";
import { createItem, listItems } from "@/lib/inbox/handlers";

export const GET = (r: NextRequest) => listItems(r);
export const POST = (r: NextRequest) => createItem(r);
