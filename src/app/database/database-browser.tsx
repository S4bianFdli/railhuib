"use client";

import { useState } from "react";
import { SaranaPhotos } from "./sarana-photos";
import { LokoLivery } from "./loko-livery";

/** Database: sarana (foto + nama) dan lokomotif per seri dengan livery. */
export function DatabaseBrowser() {
  const [tab, setTab] = useState<"sarana" | "loko">("sarana");
  const btn = (k: "sarana" | "loko", label: string) => (
    <button type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
      className={`rounded-full border px-4 py-1.5 text-sm ${tab === k ? "border-transparent bg-signal text-zinc-900" : "border-zinc-600"}`}>{label}</button>
  );
  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" className="flex gap-2">{btn("sarana", "Sarana")}{btn("loko", "Lokomotif & livery")}</div>
      {tab === "sarana" ? <SaranaPhotos /> : <LokoLivery />}
    </div>
  );
}
