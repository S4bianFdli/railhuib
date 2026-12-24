/** Pesan RAISE EXCEPTION dari fungsi GAPEKA aman ditampilkan (ditulis sendiri, tanpa data sensitif). */
export function gapekaDbError(error: { code?: string; message: string }): Response {
  switch (error.code) {
    case "P0001": return Response.json({ error: error.message }, { status: 409 });
    case "P0002": return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
    case "23505": return Response.json({ error: "Data duplikat." }, { status: 409 });
    case "23503": return Response.json({ error: "Rujukan tidak valid atau masih dipakai." }, { status: 409 });
    case "23514": return Response.json({ error: "Data melanggar aturan validasi." }, { status: 400 });
    // timeout pernyataan DB (57014) / koneksi habis / terlalu banyak koneksi: sementara, klien boleh mencoba lagi (idempoten untuk GET/RPC baca)
    case "57014": case "53300": case "53400": case "57P03": case "08006": case "08001":
      return Response.json({ error: "Server sedang sibuk. Coba lagi sebentar." }, { status: 503, headers: { "Retry-After": "10" } });
    case "42501": return Response.json({ error: "Akses ditolak." }, { status: 403 });
    default: return Response.json({ error: "Terjadi kesalahan pada server." }, { status: 500 });
  }
}
