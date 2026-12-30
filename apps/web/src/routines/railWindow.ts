/** The height of one mark, in px (RoutineChat.css). */
const SLOT = 8;
/** Room for the "N earlier" / "N later" marks at the ends. */
const ENDS = 2 * 26;

/** Which runs fit on a rail `height` px tall: all of them, or a window around the open one. */
export function railWindow(total: number, active: number, height: number, slot = SLOT): { from: number; to: number } {
  const fits = Math.max(1, Math.floor(height / slot));
  if (total <= fits) return { from: 0, to: total };
  const room = Math.max(1, Math.floor((height - ENDS) / slot));
  const from = Math.min(Math.max(0, active - Math.floor(room / 2)), total - room);
  return { from, to: from + room };
}
