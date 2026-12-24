// The outline of a hat, for menus: apart from the drawings, which load late.
/** A hat as a line icon, for a menu row or a button; `HatMark` draws one in particular. */
export function HatIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 15v-3a6 6 0 0 1 12 0v3" />
      <path d="M2 14c1 3 5 4.5 10 4.5S21 17 22 14c-1.5 1-2.7 1.3-4 1.3H6C4.7 15.3 3.5 15 2 14Z" />
    </svg>
  );
}
