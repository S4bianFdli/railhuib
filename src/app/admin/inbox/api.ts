export type Res<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; error: string };
export async function call<T = Record<string, unknown>>(method: string, url: string, body?: unknown): Promise<Res<T>> {
  try {
    const res = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const d = Array.isArray(j.issues) ? ": " + j.issues.map((i: { message: string }) => i.message).join("; ") : "";
      return { ok: false, error: (j.error ?? "Gagal.") + d };
    }
    return { ok: true, data: j as T };
  } catch { return { ok: false, error: "Jaringan bermasalah." }; }
}
