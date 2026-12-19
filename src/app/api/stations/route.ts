import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import {
  createStationSchema,
  dbErrorResponse,
  sanitizeSearch,
  toPointEwkt,
} from "@/lib/geo/stations";
import { createClient } from "@/lib/supabase/server";

/**
 * GET /api/stations?q=&coords=none|has&limit=&offset=  — publik.
 * Mengembalikan stasiun dengan latitude/longitude eksplisit. Stasiun yang
 * koordinatnya belum diketahui tetap tampil dengan latitude/longitude = null.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const q = sanitizeSearch(sp.get("q") ?? "");
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 50) || 50, 1), 100);
  const offset = Math.max(Number(sp.get("offset") ?? 0) || 0, 0);

  const supabase = await createClient();
  let query = supabase
    .from("railway_stations_public")
    .select("*", { count: "exact" })
    .order("name", { ascending: true })
    .range(offset, offset + limit - 1);
  if (q) query = query.ilike("name", `%${q}%`);
  const coords = sp.get("coords");
  if (coords === "none") query = query.is("latitude", null);
  else if (coords === "has") query = query.not("latitude", "is", null);

  const { data, error, count } = await query;
  if (error) return dbErrorResponse(error);
  return Response.json({ data, total: count ?? 0, limit, offset });
}

/**
 * POST /api/stations — hanya Admin.
 * Menolak (409) bila ada kandidat duplikat, kecuali confirmNotDuplicate=true.
 */
export async function POST(request: NextRequest) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "Body harus berupa JSON." }, { status: 400 });
  }
  const parsed = createStationSchema.safeParse(json);
  if (!parsed.success) {
    return Response.json(
      { error: "Input tidak valid.", issues: parsed.error.issues.map((i) => ({ path: i.path, message: i.message })) },
      { status: 400 },
    );
  }
  const b = parsed.data;
  const supabase = await createClient();

  if (!b.confirmNotDuplicate) {
    const { data: dups, error: dupErr } = await supabase.rpc("find_possible_duplicate_stations", {
      p_name: b.name,
      p_longitude: b.longitude,
      p_latitude: b.latitude,
    });
    if (dupErr) return dbErrorResponse(dupErr);
    if (dups && dups.length > 0) {
      return Response.json(
        {
          error: "Ditemukan kemungkinan duplikat. Periksa lalu kirim ulang dengan confirmNotDuplicate=true bila memang stasiun berbeda.",
          duplicates: dups,
        },
        { status: 409 },
      );
    }
  }

  const { data, error } = await supabase
    .from("railway_stations")
    .insert({
      name: b.name,
      alt_names: b.altNames,
      code: b.code,
      geom:
        b.latitude !== undefined && b.longitude !== undefined
          ? toPointEwkt(b.latitude, b.longitude)
          : null,
      daop_divre: b.daopDivre,
      province: b.province,
      status: b.status,
      osm_element_type: b.osmElementType,
      osm_element_id: b.osmElementId,
      source_reference: b.sourceReference,
      verification_status: b.verificationStatus,
    })
    .select("id, public_id, name")
    .single();

  if (error) return dbErrorResponse(error);
  return Response.json(data, { status: 201 });
}
