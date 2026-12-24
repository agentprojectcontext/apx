// The hats an agent puts on. An entry of their own: the panel loads them after its first screen.
import { useState } from "react";
import { BLOB_VIEWBOX, BLOBS, type BlobName } from "./blobs/catalog";
import { cx } from "./cx";
import { HAT_ART, hatName, hatRatio, seatHat } from "./hats/art";
import { HAT_IMAGES } from "./hats/images";

export const HAT_SHAPE_NAMES = Object.keys(HAT_ART);

export interface HatLook {
  /** One of HAT_SHAPE_NAMES; an unknown one is drawn as the first. */
  shape: string;
}

export interface HatMarkProps {
  look: HatLook;
  /** Pixel width, and the most it is tall (default 24). Told apart from 16 up. */
  size?: number;
  className?: string;
}

/** A hat on its own. Decorative: its name goes beside it. */
export function HatMark({ look, size = 24, className }: HatMarkProps) {
  const height = Math.min(1, hatRatio(look.shape));
  return (
    <svg
      className={cx("apx-hat", className)}
      width={size}
      height={size * height}
      viewBox={`0 0 100 ${height * 100}`}
      aria-hidden="true"
    >
      <image href={HAT_IMAGES[hatName(look.shape)]} width={100} height={height * 100} />
    </svg>
  );
}

/** Steps the styles know: how much the head shrinks under a tall hat, and how far its eyes move. */
const roomStep = (room: number) => Math.floor(room * 25) * 4;
const eyesStep = (eyes: number) => Math.ceil(eyes / 4) * 4;

/**
 * The hat an agent has on, for `<AgentAvatar hat>`. One that changes while it is on screen drops on or flies off; one
 * already on when the avatar shows just sits there.
 */
export function WornHat({ look, blob }: { look: HatLook | undefined; blob: string | undefined }) {
  const given = look?.shape;
  const [now, setNow] = useState<{ given: string | undefined; shown: string | undefined; move?: "on" | "off" }>({
    given,
    shown: given,
  });
  if (now.given !== given)
    setNow(given ? { given, shown: given, move: "on" } : { given: undefined, shown: now.shown, move: "off" });
  if (!now.shown) return null;
  const seat = seatHat(now.shown, blob, BLOBS[blob as BlobName]?.eyes ?? []);
  return (
    <svg
      className={cx("apx-hat apx-hat--worn", now.move === "off" && "is-leaving")}
      viewBox={`0 0 ${BLOB_VIEWBOX} ${BLOB_VIEWBOX}`}
      data-room={roomStep(seat.room)}
      data-eyes={eyesStep(seat.eyes)}
      aria-hidden="true"
    >
      <g
        key={now.shown}
        className={cx("apx-hat__move", now.move && `is-${now.move}`)}
        onAnimationEnd={() => now.move === "off" && setNow({ given: undefined, shown: undefined })}
      >
        <image href={HAT_IMAGES[hatName(now.shown)]} x={seat.x} y={seat.y} width={seat.width} height={seat.height} />
      </g>
    </svg>
  );
}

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
