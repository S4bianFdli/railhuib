/** Kirim balasan lewat WhatsApp Cloud API. Token & ID nomor dari env server (WA_ACCESS_TOKEN, WA_PHONE_NUMBER_ID); tidak pernah ke klien. */
const API = "https://graph.facebook.com/v21.0";

async function post(body: Record<string, unknown>): Promise<boolean> {
  const token = process.env.WA_ACCESS_TOKEN, id = process.env.WA_PHONE_NUMBER_ID;
  if (!token || !id) return false;
  try {
    const res = await fetch(`${API}/${encodeURIComponent(id)}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", ...body }), signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch { return false; }
}

export const sendText = (to: string, text: string) => post({ to, type: "text", text: { body: text.slice(0, 4000), preview_url: false } });
/** Kartu gambar (diambil WhatsApp dari URL publik) dengan keterangan. Gagal -> pemanggil mengirim teks saja. */
export const sendImage = (to: string, link: string, caption: string) => post({ to, type: "image", image: { link, caption: caption.slice(0, 1000) } });
