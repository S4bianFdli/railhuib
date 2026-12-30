/** Centang biru terverifikasi (diberikan Admin), gelar opsional, dan label role (centang ungu) untuk staf/kontributor. */
const ROLE_LABEL: Record<string, string> = { admin: "Admin", moderator: "Moderator", contributor: "Kontributor" };

function Check({ className, label, gradient }: { className: string; label: string; gradient?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={`inline-block h-4 w-4 align-text-bottom ${className}`} role="img" aria-label={label}>
      {gradient && <defs><linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#c084fc" /><stop offset="1" stopColor="#7c3aed" /></linearGradient></defs>}
      <path fill={gradient ? `url(#${gradient})` : "currentColor"} d="M10 1.5l2.2 1.3 2.5-.2 1.2 2.2 2.2 1.2-.2 2.5L19 10l-1.3 2.2.2 2.5-2.2 1.2-1.2 2.2-2.5-.2L10 19l-2.2-1.3-2.5.2-1.2-2.2-2.2-1.2.2-2.5L1 10l1.3-2.2-.2-2.5 2.2-1.2 1.2-2.2 2.5.2z" />
      <path fill="#fff" d="M8.6 12.9L6 10.3l1-1 1.6 1.6 3.7-3.7 1 1z" />
    </svg>
  );
}

export function VerifiedBadge({ verified, title, role }: { verified?: boolean | null; title?: string | null; role?: string | null }) {
  const roleLabel = role ? ROLE_LABEL[role] : undefined;
  return (
    <>
      {verified && <Check className="text-sky-400" label="Terverifikasi" />}
      {roleLabel && (
        <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-violet-500/25 to-fuchsia-500/20 py-0.5 pl-1 pr-2 text-[11px] font-medium text-violet-200 ring-1 ring-violet-400/40">
          <Check className="h-3.5 w-3.5" label={roleLabel} gradient={`rg-${role}`} />{roleLabel}
        </span>
      )}
      {title && <span className="ml-1.5 rounded-full border border-sky-400/40 px-2 py-0.5 text-[11px] text-sky-200">{title}</span>}
    </>
  );
}
