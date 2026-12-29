import type { NextRequest } from "next/server";
import { serviceClient } from "@/lib/inbox/service-client";

const hits = new Map<string, number[]>(); // pembatas laju sederhana per instans (lapis tambahan, bukan jaminan)
const WINDOW = 10 * 60_000, MAX = 8;

/**
 * POST /api/auth/signup — publik. Mendaftarkan akun TANPA konfirmasi email (atas permintaan pemilik produk).
 * Akun selalu berperan User (peran lain hanya diubah Admin). Klien lalu masuk dengan signInWithPassword.
 */
export async function POST(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "anon";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW);
  if (recent.length >= MAX) return Response.json({ error: "Terlalu banyak percobaan. Coba lagi nanti." }, { status: 429 });
  hits.set(ip, [...recent, now]);

  let body: { email?: unknown; password?: unknown };
  try { body = await request.json(); } catch { return Response.json({ error: "Body harus JSON." }, { status: 400 }); }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(email)) return Response.json({ error: "Email tidak valid." }, { status: 400 });
  if (password.length < 8 || password.length > 72) return Response.json({ error: "Kata sandi 8–72 karakter." }, { status: 400 });

  const svc = serviceClient();
  if (!svc) return Response.json({ error: "Pendaftaran belum dikonfigurasi." }, { status: 503 });
  const { error } = await svc.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) {
    const dup = /already|registered|exists/i.test(error.message);
    return Response.json({ error: dup ? "Email sudah terdaftar. Silakan masuk." : "Pendaftaran gagal. Coba lagi." }, { status: dup ? 409 : 400 });
  }
  return Response.json({ ok: true }, { status: 201 });
}
