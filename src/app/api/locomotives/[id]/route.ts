import type { NextRequest } from "next/server";
import { deleteHandler, getHandler, patchHandler, RESOURCES } from "@/lib/railway/resources";

type Ctx = RouteContext<"/api/locomotives/[id]">;

/** GET (publik) · PATCH/DELETE (Admin). ID: UUID atau ID publik. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  return getHandler(RESOURCES.locomotives, (await ctx.params).id);
}
export async function PATCH(req: NextRequest, ctx: Ctx) {
  return patchHandler(req, RESOURCES.locomotives, (await ctx.params).id);
}
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  return deleteHandler(RESOURCES.locomotives, (await ctx.params).id);
}
