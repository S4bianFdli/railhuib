export const SARANA_KINDS: [string, string][] = [
  ["locomotive", "Lokomotif"], ["krl", "KRL"], ["krd", "KRD"], ["krde", "KRDE"], ["special", "Sarana khusus/istimewa"], ["other", "Lainnya"],
];
export const KIND_LABEL: Record<string, string> = Object.fromEntries(SARANA_KINDS);
/** Jalur berawalan "/" = berkas aset bawaan di folder public; selainnya = Supabase Storage. */
export const photoUrl = (path: string) => (path.startsWith("/") ? path : `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/gallery-photos/${path}`);

export type Photo = {
  id: string; sarana_kind: string; sarana_class: string; unit_number: string | null; depot: string | null; livery_text: string | null;
  caption: string | null; photographer_name: string; storage_path: string; taken_on: string | null; status: string; created_at: string;
};

/** Memperkecil foto di perangkat (maks 1600 px, WebP) agar hemat kuota dan di bawah batas 3 MB. */
export async function compressImage(file: File, maxSide = 1600, quality = 0.82): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/webp", quality));
  if (!blob) throw new Error("Gagal memproses gambar.");
  return blob;
}

/** Lokomotif: pecah seri dan nomor unit. Foto lama yang mengisi NOMOR LENGKAP di kolom seri diperlakukan sebagai foto unit dengan seri turunannya. */
export function locoParts(p: { sarana_kind: string; sarana_class: string; unit_number: string | null }): { series: string; unit: string | null } {
  const m = p.sarana_kind === "locomotive" ? p.sarana_class.match(/^([A-Za-z]+)\s*(\d{3})\s+\d/) : null;
  if (m) return { series: `${m[1].toUpperCase()} ${m[2]}`, unit: p.unit_number || p.sarana_class.trim() };
  return { series: p.sarana_class, unit: p.unit_number || null };
}
