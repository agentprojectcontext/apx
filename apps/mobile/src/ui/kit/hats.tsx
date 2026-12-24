import { useEffect, useRef, useState } from "react";
import { Animated, Image, View } from "react-native";
import { blobEyes } from "../blobEyes";
import { hatName, hatRatio, seatHat } from "../hatArt";
import { HAT_IMAGES } from "../hatImages";
import { glide } from "../motion";

export type HatLook = { shape: string };

const drawing = (shape: string) => HAT_IMAGES[hatName(shape)] as number;

/** A hat on its own, at most `size` wide and tall. Decorative: its name goes beside it. */
export function HatMark({ look, size = 24 }: { look: HatLook; size?: number }) {
  return (
    <View accessible={false} style={{ width: size, height: size * Math.min(1, hatRatio(look.shape)) }}>
      <Image source={drawing(look.shape)} resizeMode="contain" style={{ width: "100%", height: "100%" }} />
    </View>
  );
}

/** Where a hat goes on a face, and how the face makes room for it. */
export const hatSeat = (look: HatLook, blob: string | undefined) =>
  seatHat(look.shape, blob, blobEyes[blob ?? ""]?.eyes ?? []);

/** The hat on a head `size` wide. One that changes while on screen drops on or flies off; reduced motion does neither. */
export function WornHat({ look: given, blob, size }: { look: HatLook | null; blob: string | undefined; size: number }) {
  // By value: the same hat read again must not cut its own drop.
  const look = given?.shape ?? null;
  const [shown, setShown] = useState(look);
  const last = useRef(look);
  // 0 gone, 1 sitting.
  const on = useRef(new Animated.Value(look ? 1 : 0)).current;
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (last.current === look) return;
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
  const seat = hatSeat({ shape: shown }, blob);
  const unit = size / 256;
  const from = (away: number, sitting = 0) => on.interpolate({ inputRange: [0, 1], outputRange: [away, sitting] });
  const turn = on.interpolate({ inputRange: [0, 1], outputRange: [leaving ? "150deg" : "-38deg", "0deg"] });
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: seat.x * unit,
        top: seat.y * unit,
        width: seat.width * unit,
        height: seat.height * unit,
        transformOrigin: "bottom",
        opacity: on.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 1] }),
        transform: [
          { translateX: from(leaving ? size * 0.4 : 0) },
          { translateY: from(-size * 0.6) },
          { rotate: turn },
        ],
      }}
    >
      <Image source={drawing(shown)} resizeMode="contain" style={{ width: "100%", height: "100%" }} />
    </Animated.View>
  );
}
