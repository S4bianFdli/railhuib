import { attachmentInput, itemInput, pubRevise, pubWithdraw, reviewBody, safeFileName, sniffMime, sourceInput } from "../../src/lib/inbox/schemas";
const t: [string, boolean][] = []; const ok = (n: string, c: boolean) => t.push([n, c]);
ok("teks saja valid", itemInput.safeParse({ title: "Gangguan KA 123", body: "terlambat" }).success);
ok("tautan https saja valid", itemInput.safeParse({ title: "Info resmi", externalUrl: "https://kai.id/info" }).success);
ok("tanpa isi & tautan ditolak", !itemInput.safeParse({ title: "Judul saja" }).success);
ok("tautan http ditolak", !itemInput.safeParse({ title: "Judul", externalUrl: "http://kai.id/x" }).success);
ok("tautan javascript: ditolak", !itemInput.safeParse({ title: "Judul", externalUrl: "javascript:alert(1)" }).success);
ok("judul pendek ditolak", !itemInput.safeParse({ title: "ab", body: "x" }).success);
ok("field tak dikenal (status) ditolak", !itemInput.safeParse({ title: "Judul", body: "x", status: "approved" }).success);
ok("kategori tak dikenal ditolak", !itemInput.safeParse({ title: "Judul", body: "x", category: "gosip" }).success);
ok("relasi entitas valid & batas 10", itemInput.safeParse({ title: "Judul", body: "x", related: [{ type: "station", ref: "GMR" }] }).success && !itemInput.safeParse({ title: "Judul", body: "x", related: Array.from({ length: 11 }, () => ({ type: "station", ref: "A" })) }).success);
const h = "a".repeat(64);
ok("lampiran valid", attachmentInput.safeParse({ path: "uuid/item/f.pdf", mime: "application/pdf", bytes: 1000, sha256: h }).success);
ok("SVG/HTML ditolak", !attachmentInput.safeParse({ path: "u/i/f.svg", mime: "image/svg+xml", bytes: 10, sha256: h }).success && !attachmentInput.safeParse({ path: "u/i/f.html", mime: "text/html", bytes: 10, sha256: h }).success);
ok("lampiran > 10 MB ditolak", !attachmentInput.safeParse({ path: "u/i/f.pdf", mime: "application/pdf", bytes: 10_485_761, sha256: h }).success);
ok("nama berkas dibersihkan", safeFileName("../../etc/passwd") === "passwd" && safeFileName("a<b>\"c\".jpg") === "a_b__c_.jpg" && safeFileName("C:\\x\\laporan 1.pdf") === "laporan 1.pdf");
const u8 = (...n: number[]) => new Uint8Array(n);
ok("magic bytes JPEG/PNG/WEBP/PDF dikenali", sniffMime(u8(0xff, 0xd8, 0xff, 0xe0)) === "image/jpeg" && sniffMime(u8(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) === "image/png"
  && sniffMime(u8(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50)) === "image/webp" && sniffMime(new TextEncoder().encode("%PDF-1.7")) === "application/pdf");
ok("HTML/SVG/EXE menyamar sebagai gambar ditolak", sniffMime(new TextEncoder().encode("<svg xmlns=")) === null && sniffMime(new TextEncoder().encode("<html>")) === null && sniffMime(u8(0x4d, 0x5a, 0x90, 0)) === null);
ok("tolak/minta info wajib pesan", !reviewBody.reject.safeParse({}).success && !reviewBody.request_info.safeParse({ message: "ab" }).success && reviewBody.reject.safeParse({ message: "Tidak ada sumber" }).success);
ok("aksi tinjauan menolak field tak dikenal (mis. status langsung)", !reviewBody.approve.safeParse({ status: "published" }).success && !reviewBody.start.safeParse({ status: "approved" }).success);
ok("terbitkan: basis wajib & dari daftar, https saja", !reviewBody.publish.safeParse({ title: "Judul", summary: "Ringkasan" }).success && !reviewBody.publish.safeParse({ title: "Judul", summary: "Ringkasan", basis: "asal" }).success
  && !reviewBody.publish.safeParse({ title: "Judul", summary: "Ringkasan", basis: "admin_verified", sourceUrl: "http://x.id/a" }).success && reviewBody.publish.safeParse({ title: "Judul", summary: "Ringkasan", basis: "community_report" }).success);
ok("sumber: nama wajib, https saja, reliabilitas dari daftar", !sourceInput.safeParse({ name: "a" }).success && !sourceInput.safeParse({ name: "KAI", url: "http://kai.id/x" }).success && !sourceInput.safeParse({ name: "KAI", reliability: "pasti-benar" }).success && sourceInput.safeParse({ name: "KAI", url: "https://kai.id" }).success);
ok("koreksi wajib catatan; tarik wajib alasan", !pubRevise.safeParse({ title: "Judul", summary: "Ringkasan" }).success && !pubWithdraw.safeParse({ reason: "" }).success && pubWithdraw.safeParse({ reason: "Keliru" }).success);
let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`); process.exit(f ? 1 : 0);
