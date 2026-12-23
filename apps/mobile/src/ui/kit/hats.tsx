import { useEffect, useMemo, useRef, useState } from "react";
import { Animated } from "react-native";
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop } from "react-native-svg";
import { HAT_FIT, HAT_FIT_ANY, hatArt, hatPaint, hatTone } from "../hatArt";
import { glide } from "../motion";

export type HatLook = { shape: string; color: string };

const TAGS = { path: Path, circle: Circle, ellipse: Ellipse, rect: Rect } as const;
const gradient = (name: string) => `url(#${name})`;

/** The drawing alone, around 0,0. Each Svg keeps its own gradients, so their ids may repeat. */
function HatArtwork({ look }: { look: HatLook }) {
  const tone = hatTone(look.color);
  return (
    <>
      <Defs>
        <RadialGradient id="body" cx="0.34" cy="0.2" rx="0.95" ry="0.95" fx="0.34" fy="0.2">
          <Stop offset="0" stopColor={tone.light} />
          <Stop offset="0.42" stopColor={tone.base} />
          <Stop offset="1" stopColor={tone.deep} />
        </RadialGradient>
        <LinearGradient id="under" x1="0.1" x2="0.7" y1="0" y2="1">
          <Stop offset="0" stopColor={tone.base} />
          <Stop offset="1" stopColor={tone.deep} />
        </LinearGradient>
        <RadialGradient id="pom" cx="0.36" cy="0.28" rx="0.8" ry="0.8" fx="0.36" fy="0.28">
          <Stop offset="0" stopColor="#fff" />
          <Stop offset="1" stopColor={tone.light} />
        </RadialGradient>
        <RadialGradient id="shine" cx="0.5" cy="0.5" rx="0.5" ry="0.5" fx="0.5" fy="0.5">
          <Stop offset="0" stopColor="#fff" stopOpacity="0.34" />
          <Stop offset="1" stopColor="#fff" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      {hatArt(look.shape).nodes.map(([tag, attrs]) => {
        const Tag = TAGS[tag] as typeof Path;
        const paint = (value: string | number | undefined) => hatPaint(value, tone, gradient) as string;
        return (
          <Tag
            key={`${tag}:${JSON.stringify(attrs)}`}
            {...(attrs as object)}
            {...(attrs.fill === undefined ? {} : { fill: paint(attrs.fill) })}
            {...(attrs.stroke === undefined ? {} : { stroke: paint(attrs.stroke) })}
          />
        );
      })}
    </>
  );
}

/** A hat on its own. Decorative: its name goes beside it. */
export function HatMark({ look, size = 24 }: { look: HatLook; size?: number }) {
  const art = hatArt(look.shape);
  const [x, y, w, h] = art.box;
  // Every hat fills its width, so they are told apart when small; a narrow one keeps some air.
  const width = Math.max(w, h, 118) + 4;
  const height = h + 4;
  return (
    <Svg
      width={size}
      height={(size * height) / width}
      viewBox={`${x + w / 2 - width / 2} ${y - 2} ${width} ${height}`}
      accessible={false}
    >
      <G transform={`rotate(${art.tilt})`}>
        <HatArtwork look={look} />
      </G>
    </Svg>
  );
}

/** Room around the head's square, in its units: a hat reaches out of it and Android cuts at an Svg's edge. */
const ROOM = 64;
const same = (a: HatLook | null, b: HatLook | null) => a?.shape === b?.shape && a?.color === b?.color;

/** The hat on a head `size` wide. One that changes while on screen drops on or flies off; reduced motion does neither. */
export function WornHat({ look: given, blob, size }: { look: HatLook | null; blob: string | undefined; size: number }) {
  // By value: the same hat read again must not cut its own drop.
  const { shape, color } = given ?? {};
  const look = useMemo(() => (shape && color ? { shape, color } : null), [shape, color]);
  const [shown, setShown] = useState(look);
  const last = useRef(look);
  // 0 gone, 1 sitting.
  const on = useRef(new Animated.Value(look ? 1 : 0)).current;
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (same(last.current, look)) return;
    last.current = look;
    setLeaving(!look);
    if (look) {
      setShown(look);
      on.setValue(0);
      const drop = glide(on, 1, 550, "bounce");
      drop.start();
      return () => drop.stop();
    }
    const fly = glide(on, 0, 450, "in");
    fly.start(({ finished }) => finished && setShown(null));
    return () => fly.stop();
  }, [look, on]);
  if (!shown) return null;
  const art = hatArt(shown.shape);
  const [x, y, width] = HAT_FIT[blob ?? ""] ?? HAT_FIT_ANY;
  const unit = size / 256;
  const side = (256 + ROOM * 2) * unit;
  const from = (away: number, sitting = 0) => on.interpolate({ inputRange: [0, 1], outputRange: [away, sitting] });
  const turn = on.interpolate({ inputRange: [0, 1], outputRange: [leaving ? "150deg" : "-38deg", "0deg"] });
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: -ROOM * unit,
        top: -ROOM * unit,
        width: side,
        height: side,
        opacity: on.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 1] }),
        transform: [
          { translateX: from(leaving ? size * 0.4 : 0) },
          { translateY: from(-size * 0.6) },
          { rotate: turn },
        ],
      }}
    >
      <Svg
        width={side}
        height={side}
        viewBox={`${-ROOM} ${-ROOM} ${256 + ROOM * 2} ${256 + ROOM * 2}`}
        accessible={false}
      >
        <G transform={`translate(${x} ${y}) scale(${width * art.scale}) rotate(${art.tilt})`}>
          <HatArtwork look={shown} />
        </G>
      </Svg>
    </Animated.View>
  );
}
