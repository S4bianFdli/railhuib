"use client";

import { createClient } from "@/lib/supabase/client";

const MAX_EDGE = 1600;
const THUMB_EDGE = 400;

async function toJpeg(file: File, edge: number): Promise<{ blob: Blob; width: number; height: number }> {
  // Menggambar ulang ke canvas membuang seluruh metadata (EXIF/GPS) dan mengecilkan ukuran.
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, edge / Math.max(bmp.width, bmp.height));
  const width = Math.max(1, Math.round(bmp.width * scale));
  const height = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", edge === THUMB_EDGE ? 0.7 : 0.82));
  canvas.width = 0; canvas.height = 0; // lepas memori (perangkat 2–3 GB)
  if (!blob) throw new Error("Gagal memproses gambar.");
  return { blob, width, height };
}

async function sha256Hex(b: Blob) {
  const d = await crypto.subtle.digest("SHA-256", await b.arrayBuffer());
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export type PhotoMeta = { photographer?: string; rights: "own" | "licensed" | "permission" | "unknown" };

/** Memproses (satu per satu), mengunggah langsung ke Storage dengan sesi pengguna, lalu mendaftarkan ke API. */
export async function uploadPhoto(submissionId: string, file: File, meta: PhotoMeta): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!file.type.startsWith("image/")) return { ok: false, error: `${file.name}: bukan gambar.` };
  if (file.size > 25 * 1024 * 1024) return { ok: false, error: `${file.name}: terlalu besar (maks 25 MB sebelum dikompres).` };
  try {
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return { ok: false, error: "Masuk dulu untuk mengunggah foto." };
    const main = await toJpeg(file, MAX_EDGE);
    const thumb = await toJpeg(file, THUMB_EDGE);
    if (main.blob.size > 3_145_728) return { ok: false, error: `${file.name}: masih >3 MB setelah dikompres.` };
    const hash = await sha256Hex(main.blob);
    const base = `${auth.user.id}/${submissionId}/${crypto.randomUUID()}`;
    const path = `${base}.jpg`, thumbPath = `${base}-t.jpg`;
    const up1 = await supabase.storage.from("sensus-photos").upload(path, main.blob, { contentType: "image/jpeg", upsert: false });
    if (up1.error) return { ok: false, error: `${file.name}: ${up1.error.message}` };
    const up2 = await supabase.storage.from("sensus-photos").upload(thumbPath, thumb.blob, { contentType: "image/jpeg", upsert: false });
    if (up2.error) { await supabase.storage.from("sensus-photos").remove([path]); return { ok: false, error: `${file.name}: ${up2.error.message}` }; }
    const res = await fetch(`/api/sensus/submissions/${submissionId}/photos`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, thumbPath, mime: "image/jpeg", bytes: main.blob.size, width: main.width, height: main.height, sha256: hash, photographer: meta.photographer || undefined, rights: meta.rights }),
    });
    if (!res.ok) {
      await supabase.storage.from("sensus-photos").remove([path, thumbPath]); // bersihkan yatim
      const j = await res.json().catch(() => ({}));
      return { ok: false, error: `${file.name}: ${j.error ?? "gagal mendaftarkan"}` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: `${file.name}: gagal diproses.` };
  }
}

/** Gambar JPEG kecil (maks 1024 px, metadata dibuang) sebagai base64 tanpa awalan, untuk ekstraksi AI. */
export async function imageForAi(file: File): Promise<string> {
  const { blob } = await toJpeg(file, 1024);
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
