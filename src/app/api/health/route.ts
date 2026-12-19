import { createClient } from "@/lib/supabase/server";

/** Health check publik: memastikan aplikasi dapat menjangkau database. */
export async function GET() {
  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .select("id", { head: true, count: "exact" })
    .limit(1);

  if (error) {
    return Response.json({ status: "degraded", database: "error" }, { status: 503 });
  }
  return Response.json({ status: "ok", database: "ok" });
}
