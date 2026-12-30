import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Hanya menyegarkan sesi Supabase (cookie) pada setiap request halaman.
 * BUKAN lapisan otorisasi: permission selalu diperiksa ulang di backend
 * (lib/auth/rbac.ts) dan di database (RLS).
 */
let maint: { at: number; enabled: boolean; message: string } = { at: 0, enabled: false, message: "" };
const OPEN_PREFIX = ["/admin", "/login", "/maintenance", "/api/admin", "/api/auth", "/api/health", "/api/inbox/jobs", "/api/wa", "/api/me", "/auth"];

/** Status maintenance (cache memori 20 dtk per instance; gagal baca = situs tetap terbuka). */
async function maintenance() {
  if (Date.now() - maint.at < 20000) return maint;
  try {
    const r = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/site_settings?key=eq.maintenance&select=value`, {
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, authorization: `Bearer ${process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!}` },
      signal: AbortSignal.timeout(1500),
    });
    if (r.ok) {
      const rows = (await r.json()) as { value?: { enabled?: boolean; message?: string } }[];
      maint = { at: Date.now(), enabled: !!rows[0]?.value?.enabled, message: rows[0]?.value?.message ?? "" };
    } else maint = { ...maint, at: Date.now() };
  } catch { maint = { ...maint, at: Date.now() }; }
  return maint;
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (!OPEN_PREFIX.some((p) => path === p || path.startsWith(p + "/"))) {
    const m = await maintenance();
    if (m.enabled) {
      if (path.startsWith("/api/")) return NextResponse.json({ error: "Situs sedang maintenance." }, { status: 503, headers: { "Retry-After": "300" } });
      const url = request.nextUrl.clone();
      url.pathname = "/maintenance";
      url.search = m.message ? `?m=${encodeURIComponent(m.message)}` : "";
      return NextResponse.rewrite(url, { status: 503 });
    }
  }
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Memicu refresh token bila perlu.
  await supabase.auth.getUser();

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|data/|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
