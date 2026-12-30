import { SiteNav } from "@/components/site-nav";
import { Feed } from "./feed";
import { DailyChat } from "./chat";

export const metadata = { title: "Komunitas Railfans — RailHub" };

export default function Page() {
  return (
    <>
      <SiteNav />
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-5 pb-20 pt-10">
        <header className="flex flex-col gap-2">
          <p className="eyebrow">Komunitas</p>
          <h1 className="text-3xl font-semibold tracking-tight">Railfans RailHub</h1>
          <p className="text-sm text-zinc-400">Obrolan dan kabar dari sesama railfans. Isi komunitas adalah pendapat anggota, <strong>bukan informasi resmi operator</strong>. Dilarang spam, SARA, dan data palsu; konten dapat dilaporkan dan dimoderasi.</p>
        </header>
        <DailyChat />
        <Feed />
      </main>
    </>
  );
}
