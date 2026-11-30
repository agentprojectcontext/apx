/** Chrome's logo, in its own colours (never recoloured), to say a page is in the owner's Chrome. */
export function ChromeMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 24 3.22 12A24 24 0 0 1 44.78 12Z" />
      <path fill="#FBBC05" d="M24 24 44.78 12A24 24 0 0 1 24 48Z" />
      <path fill="#34A853" d="M24 24 24 48A24 24 0 0 1 3.22 12Z" />
      <circle cx="24" cy="24" r="11" fill="#FFFFFF" />
      <circle cx="24" cy="24" r="8.5" fill="#4285F4" />
    </svg>
  );
}
