import type { Metadata } from "next";
import { NewInboxForm } from "./form";

export const metadata: Metadata = { title: "Kirim informasi — RailHub" };

export default function NewInboxPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Kirim informasi</h1>
        <p className="text-sm text-zinc-500">Tulis apa yang Anda ketahui dan sertakan sumbernya. Kiriman bersifat privat sampai Admin meninjau dan menerbitkannya.</p>
      </header>
      <NewInboxForm />
    </main>
  );
}
