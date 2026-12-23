// The hats an agent puts on. An entry of their own: the panel loads them after its first screen.
import { createElement, type SVGProps, useId, useState } from "react";
import { cx } from "./cx";
import { HAT_ART, HAT_FIT, HAT_FIT_ANY, HAT_TONES, type HatTone, hatArt, hatPaint, hatTone } from "./hats/art";

export const HAT_SHAPE_NAMES = Object.keys(HAT_ART);
export const HAT_COLOR_NAMES = Object.keys(HAT_TONES);

export interface HatLook {
  /** One of HAT_SHAPE_NAMES; an unknown one is drawn as the first. */
  shape: string;
  /** One of HAT_COLOR_NAMES; an unknown one is drawn as the first. */
  color: string;
}

function Gradients({ id, tone }: { id: string; tone: HatTone }) {
  return (
    <defs>
      <radialGradient id={`${id}body`} cx=".34" cy=".2" r=".95">
        <stop offset="0" stopColor={tone.light} />
        <stop offset=".42" stopColor={tone.base} />
        <stop offset="1" stopColor={tone.deep} />
      </radialGradient>
      <linearGradient id={`${id}under`} x1=".1" x2=".7" y1="0" y2="1">
        <stop offset="0" stopColor={tone.base} />
        <stop offset="1" stopColor={tone.deep} />
      </linearGradient>
      <radialGradient id={`${id}pom`} cx=".36" cy=".28" r=".8">
        <stop offset="0" stopColor="#fff" />
        <stop offset="1" stopColor={tone.light} />
      </radialGradient>
      <radialGradient id={`${id}shine`}>
        <stop offset="0" stopColor="#fff" stopOpacity=".34" />
        <stop offset="1" stopColor="#fff" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

/** The drawing alone, around 0,0, to put inside another svg. */
function HatArtwork({ look }: { look: HatLook }) {
  const id = `h${useId().replaceAll(/\W/g, "")}`;
  const tone = hatTone(look.color);
  const paint = (v: string | number | undefined) => hatPaint(v, tone, (name) => `url(#${id}${name})`);
  return (
    <>
      <Gradients id={id} tone={tone} />
      {hatArt(look.shape).nodes.map(([tag, attrs], i) =>
        createElement(tag, {
          key: i,
          ...attrs,
          ...(attrs.fill === undefined ? {} : { fill: paint(attrs.fill) }),
          ...(attrs.stroke === undefined ? {} : { stroke: paint(attrs.stroke) }),
        } as SVGProps<SVGElement>),
      )}
    </>
  );
}

export interface HatMarkProps {
  look: HatLook;
  /** Pixel width (default 24). Told apart from 16 up. */
  size?: number;
  /** Two eyes wait under the brim: for a hat shown large that nobody has on. */
  peek?: boolean;
  className?: string;
}

/** A hat on its own. Decorative: its name goes beside it. */
export function HatMark({ look, size = 24, peek = false, className }: HatMarkProps) {
  const art = hatArt(look.shape);
  const [x, y, w, h] = art.box;
  const bottom = peek ? 54 : y + h;
  // Every hat fills its width, so they are told apart when small; a narrow one keeps some air.
  const width = Math.max(w, bottom - y, 118) + 4;
  const height = bottom - y + 4;
  return (
    <svg
      className={cx("apx-hat", className)}
      width={size}
      height={(size * height) / width}
      viewBox={`${x + w / 2 - width / 2} ${y - 2} ${width} ${height}`}
      aria-hidden="true"
    >
      {peek && (
        <>
          <path d="M-41,-4 C-44,42 -34,50 0,50 C34,50 44,42 41,-4Z" fill="#17171a" />
          <g className="apx-hat__eyes">
            <rect x="-15" y="16" width="9" height="18" rx="4.5" fill="#3ae7b0" />
            <rect x="7" y="16" width="9" height="18" rx="4.5" fill="#3ae7b0" />
          </g>
        </>
      )}
      <g transform={`rotate(${art.tilt})`}>
        <HatArtwork look={look} />
      </g>
    </svg>
  );
}

const same = (a: HatLook | undefined, b: HatLook | undefined) => a?.shape === b?.shape && a?.color === b?.color;

/**
 * The hat an agent has on, for `<AgentAvatar hat>`. One that changes while it is on screen drops on or flies off; one
 * already on when the avatar shows just sits there.
 */
export function WornHat({ look, blob }: { look: HatLook | undefined; blob: string | undefined }) {
  const [now, setNow] = useState<{ given: HatLook | undefined; shown: HatLook | undefined; move?: "on" | "off" }>({
    given: look,
    shown: look,
  });
  if (!same(now.given, look))
    setNow(look ? { given: look, shown: look, move: "on" } : { given: undefined, shown: now.shown, move: "off" });
  if (!now.shown) return null;
  const art = hatArt(now.shown.shape);
  const [x, y, width] = HAT_FIT[blob ?? ""] ?? HAT_FIT_ANY;
  return (
    <svg
      className={cx("apx-hat apx-hat--worn", now.move === "off" && "is-leaving")}
      viewBox="0 0 256 256"
      aria-hidden="true"
    >
      <g transform={`translate(${x} ${y}) scale(${width * art.scale}) rotate(${art.tilt})`}>
        <g
          key={`${now.shown.shape}:${now.shown.color}`}
          className={cx("apx-hat__move", now.move && `is-${now.move}`)}
          onAnimationEnd={() => now.move === "off" && setNow({ given: undefined, shown: undefined })}
        >
          <HatArtwork look={now.shown} />
        </g>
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
