"use client";

import { createClient } from "@/lib/supabase/client";
import { ATTACH_MIME, sniffMime } from "./schemas";

const MAX_EDGE = 1600;
const MAX_BYTES = 10 * 1024 * 1024;

async function shrinkImage(file: File): Promise<Blob> {
  // Menggambar ulang ke canvas membuang metadata (EXIF/GPS) dan memperkecil ukuran untuk jaringan lemah.
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
  c.width = 0; c.height = 0;
  if (!blob) throw new Error("gagal memproses gambar");
  return blob;
}

async function sha256Hex(b: Blob) {
  const d = await crypto.subtle.digest("SHA-256", await b.arrayBuffer());
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Satu berkas: validasi tipe (magic bytes), perkecil gambar, unggah ke Storage dengan sesi pengguna, daftarkan ke API. */
export async function uploadInboxFile(itemId: string, file: File): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const kind = sniffMime(head);
    if (!kind || !(ATTACH_MIME as readonly string[]).includes(kind)) return { ok: false, error: `${file.name}: hanya JPEG, PNG, WebP, atau PDF.` };
    if (file.size > 25 * 1024 * 1024) return { ok: false, error: `${file.name}: terlalu besar.` };
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return { ok: false, error: "Masuk dulu untuk mengunggah." };
    const isPdf = kind === "application/pdf";
    const blob: Blob = isPdf ? file : await shrinkImage(file);
    const mime = isPdf ? "application/pdf" : "image/jpeg";
    if (blob.size > MAX_BYTES) return { ok: false, error: `${file.name}: melebihi 10 MB.` };
    const sha = await sha256Hex(blob);
    const path = `${auth.user.id}/${itemId}/${crypto.randomUUID()}.${isPdf ? "pdf" : "jpg"}`;
    const up = await supabase.storage.from("inbox-files").upload(path, blob, { contentType: mime, upsert: false });
    if (up.error) return { ok: false, error: `${file.name}: ${up.error.message}` };
    const res = await fetch(`/api/inbox/items/${itemId}/attachments`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, originalName: file.name, mime, bytes: blob.size, sha256: sha }),
    });
    if (!res.ok) {
      await supabase.storage.from("inbox-files").remove([path]);
      const j = await res.json().catch(() => ({}));
      return { ok: false, error: `${file.name}: ${j.error ?? "gagal mendaftarkan"}` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: `${file.name}: gagal diproses.` };
  }
}
