import { authErrorResponse, requireRole } from "@/lib/auth/rbac";

/** Mengembalikan identitas dan role pengguna yang sedang login. */
export async function GET() {
  try {
    const session = await requireRole("user");
    return Response.json({ userId: session.userId, role: session.role });
  } catch (err) {
    return authErrorResponse(err);
  }
}
