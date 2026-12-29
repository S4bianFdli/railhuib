export function Logo() {
  return (
    <span className="inline-flex items-center gap-2 font-semibold tracking-tight">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
        <rect width="26" height="26" rx="7" fill="#0c1322" stroke="rgba(160,190,255,.35)" />
        <path d="M8 4 L5 22 M18 4 L21 22" stroke="#22d3ee" strokeWidth="2" strokeLinecap="round" />
        <path d="M7 9h12M6.3 14h13.4M5.6 19h14.8" stroke="#fbbf24" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span>Rail<span className="text-signal">Hub</span></span>
    </span>
  );
}

