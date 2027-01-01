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
