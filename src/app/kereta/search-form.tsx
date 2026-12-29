"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function SearchForm() {
  const r = useRouter();
  const [v, setV] = useState("");
  return (
    <form onSubmit={(e) => { e.preventDefault(); const n = v.trim(); if (n) r.push(`/kereta/${encodeURIComponent(n)}`); }} className="flex gap-2">
      <input value={v} onChange={(e) => setV(e.target.value)} inputMode="numeric" placeholder="Nomor KA, mis. 181" aria-label="Nomor KA" className="input-glass flex-1" />
      <button className="btn-signal" type="submit">Cari</button>
    </form>
  );
}
