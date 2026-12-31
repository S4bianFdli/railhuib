"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { Logo } from "@/components/logo";

type Mode = "signin" | "signup";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const supabase = createClient();

    if (mode === "signin") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      setBusy(false);
      if (error) {
        setError("Email atau kata sandi salah.");
        return;
      }
      // Admin langsung ke panel Admin; pengguna lain ke beranda.
      let dest = "/";
      try {
        const me = await fetch("/api/me");
        if (me.ok && ((await me.json()) as { role?: string }).role === "admin") dest = "/admin";
      } catch { /* tetap ke beranda */ }
      router.push(dest);
      router.refresh();
      return;
    }

    // Daftar tanpa konfirmasi email: server membuat akun terkonfirmasi, lalu langsung masuk.
    const res = await fetch("/api/auth/signup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
    if (!res.ok) {
      setBusy(false);
      setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Pendaftaran gagal. Coba lagi.");
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) {
      setNotice("Akun dibuat. Silakan masuk.");
      setMode("signin");
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-sm flex-col justify-center gap-6 px-4 sm:px-6 py-16">
      <Link href="/" aria-label="Beranda"><Logo /></Link>
      <div className="glass flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {mode === "signin" ? "Masuk ke RailHub" : "Daftar akun RailHub"}
        </h1>
        <p className="text-sm text-zinc-500">
          Daftar tanpa konfirmasi email. Akun baru otomatis berperan sebagai User. Peran lain hanya dapat diubah oleh Admin.
        </p>
      </header>

      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm">
          Email
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="input-glass"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Kata sandi
          <input
            type="password"
            required
            minLength={8}
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="input-glass"
          />
        </label>

        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-300">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
            {notice}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="btn-signal"
        >
          {busy ? "Memproses…" : mode === "signin" ? "Masuk" : "Daftar"}
        </button>
      </form>

      <button
        type="button"
        onClick={() => {
          setMode(mode === "signin" ? "signup" : "signin");
          setError(null);
          setNotice(null);
        }}
        className="text-sm text-zinc-500 underline underline-offset-4"
      >
        {mode === "signin" ? "Belum punya akun? Daftar" : "Sudah punya akun? Masuk"}
      </button>
      </div>
    </main>
  );
}
