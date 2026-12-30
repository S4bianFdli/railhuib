import { createClient } from "@/lib/supabase/server";

export const ROLES = ["user", "contributor", "moderator", "admin"] as const;
export type AppRole = (typeof ROLES)[number];

const RANK: Record<AppRole, number> = { user: 0, contributor: 1, moderator: 2, admin: 3 };

export type Session = {
  userId: string;
  role: AppRole;
};

export class AuthError extends Error {
  constructor(
    public readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Mengambil sesi dari server. Memakai getUser() (memverifikasi token ke
 * Supabase Auth), bukan getSession() yang hanya membaca cookie.
 * Role dibaca dari tabel user_roles (sumber kebenaran tunggal di database).
 */
export async function getSession(): Promise<Session | null> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;

  const { data, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (error || !data) return null;
  return { userId: auth.user.id, role: data.role as AppRole };
}

/** Wajib login dengan role minimal `minRole`. Melempar AuthError bila gagal. */
export async function requireRole(minRole: AppRole): Promise<Session> {
  const session = await getSession();
  if (!session) throw new AuthError(401, "Autentikasi diperlukan.");
  if (RANK[session.role] < RANK[minRole]) {
    throw new AuthError(403, "Akses ditolak.");
  }
  return session;
}

/** Mengubah AuthError menjadi Response JSON; error lain dilempar ulang. */
export function authErrorResponse(err: unknown): Response {
  if (err instanceof AuthError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  throw err;
}
