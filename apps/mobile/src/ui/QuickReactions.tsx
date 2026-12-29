import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, type GestureResponderEvent, View } from "react-native";
import type { ApxClient, Message } from "../protocol";
import { ReactionPicker } from "./ReactionPicker";
import { makeStyles } from "./theme";

type Box = { width: number; height: number; top: number; left: number };
const margin = 12;
const height = 56;

/** Use the edge of short replies, or the tapped line when an answer spans the viewport. */
export function reactionPosition(view: Box, text: Box, x: number, y: number) {
  const width = Math.min(296, view.width - 2 * margin);
  if (width < 188 || view.height < height + 2 * margin) return undefined;
  const left = Math.max(margin, Math.min(view.width - margin - width, x - view.left - width / 2));
  const above = text.top - view.top - height - 6;
  const below = text.top - view.top + text.height + 6;
  const last = view.height - margin - height;
  const near = y - view.top;
  const top =
    above >= margin && near - (above + height) < 120
      ? above
      : below <= last && below - near < 120
        ? below
        : near >= margin + height + 20
          ? near - height - 20
          : near + 20;
  return { left, top: Math.max(margin, Math.min(last, top)), width };
}

export type ShowReactions = (e: GestureResponderEvent, message: Message, client: ApxClient) => void;
type Target = { message: Message; client: ApxClient; position: NonNullable<ReturnType<typeof reactionPosition>> };

/** A sibling of the inverted list, not a modal: the next touch can scroll the chat immediately. */
export function useQuickReactions(viewport: RefObject<View | null>, thread: string) {
  const [target, setTarget] = useState<Target>();
  const revision = useRef(0);
  const active = useRef(false);
  const s = useStyles();
  const close = useCallback(() => {
    revision.current++;
    if (active.current) setTarget(undefined);
    active.current = false;
  }, []);
  useEffect(() => {
    if (!target) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => listener.remove();
  }, [target, close]);
  useEffect(() => {
    if (target && target.message.thread_id !== thread) close();
  }, [thread, target, close]);
  const open = useCallback<ShowReactions>(
    (e, message, client) => {
      const request = ++revision.current;
      const { pageX, pageY } = e.nativeEvent;
      e.currentTarget.measure((_x, _y, width, height, left, top) => {
        const text = { width, height, left, top };
        viewport.current?.measure((_x, _y, width, height, left, top) => {
          if (request !== revision.current) return;
          const position = reactionPosition({ width, height, left, top }, text, pageX, pageY);
          if (!position) return;
          active.current = true;
          setTarget({ client, message, position });
        });
      });
    },
    [viewport],
  );
  const bubble =
    target && target.message.thread_id === thread ? (
      <View
        testID="quick-reactions"
        style={[s.bubble, target.position]}
        onTouchStart={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        onAccessibilityEscape={close}
      >
        <ReactionPicker key={target.message.id} client={target.client} message={target.message} close={close} compact />
      </View>
    ) : null;
  return { bubble, open, close };
}
const useStyles = makeStyles((theme) => ({
  bubble: {
    position: "absolute",
    height,
    borderRadius: height / 2,
    backgroundColor: theme.surfaceRaised,
    borderWidth: 1,
    borderColor: theme.borderStrong,
    elevation: 6,
    zIndex: 3,
    justifyContent: "center",
    paddingHorizontal: 5,
  },
}));
