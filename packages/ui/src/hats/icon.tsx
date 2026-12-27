// The hat of the menus: apart from the drawings, which load late. The phone shows the same one.
import { HardHat } from "lucide-react";

/** A hat as a line icon, for a menu row or a button; `HatMark` draws one in particular. */
export function HatIcon({ size = 16 }: { size?: number }) {
  return <HardHat size={size} aria-hidden="true" />;
}
