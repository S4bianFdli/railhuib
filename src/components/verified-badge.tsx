/** Centang biru terverifikasi (diberikan Admin) + gelar opsional. */
export function VerifiedBadge({ verified, title }: { verified?: boolean | null; title?: string | null }) {
  return (
    <>
      {verified && (
        <svg viewBox="0 0 20 20" className="inline-block h-4 w-4 align-text-bottom text-sky-400" role="img" aria-label="Terverifikasi">
          <path fill="currentColor" d="M10 1.5l2.2 1.3 2.5-.2 1.2 2.2 2.2 1.2-.2 2.5L19 10l-1.3 2.2.2 2.5-2.2 1.2-1.2 2.2-2.5-.2L10 19l-2.2-1.3-2.5.2-1.2-2.2-2.2-1.2.2-2.5L1 10l1.3-2.2-.2-2.5 2.2-1.2 1.2-2.2 2.5.2z" />
          <path fill="#fff" d="M8.6 12.9L6 10.3l1-1 1.6 1.6 3.7-3.7 1 1z" />
        </svg>
      )}
      {title && <span className="ml-1.5 rounded-full border border-sky-400/40 px-2 py-0.5 text-[11px] text-sky-200">{title}</span>}
    </>
  );
}
