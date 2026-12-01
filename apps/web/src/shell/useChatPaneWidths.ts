import { useLayoutEffect, useRef, useState } from "react";

const DIVIDER_WIDTH = 9;
const MIN_SHARE = 0.2;

export function useChatPaneWidths(count: number, enabled: boolean) {
  const container = useRef<HTMLFieldSetElement>(null);
  const [width, setWidth] = useState(0);
  const [custom, setCustom] = useState<number[]>([]);
  const shares = custom.length === count ? custom : Array.from({ length: count }, () => 1 / count);
  const space = Math.max(0, width - DIVIDER_WIDTH * (count - 1));

  useLayoutEffect(() => {
    const el = container.current;
    if (!enabled || !el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled]);

  function divider(index: number) {
    const left = shares[index] ?? 0;
    const pair = left + (shares[index + 1] ?? 0);
    function setLeft(share: number) {
      setCustom(shares.map((value, i) => (i === index ? share : i === index + 1 ? pair - share : value)));
    }
    return {
      width: Math.round(left * space),
      min: Math.ceil(MIN_SHARE * space),
      max: Math.max(Math.ceil(MIN_SHARE * space), Math.floor((pair - MIN_SHARE) * space)),
      onResize: (next: number) => {
        if (space > 0) setLeft(next / space);
      },
      onReset: () => setLeft(pair / 2),
    };
  }

  return { container, shares, divider };
}
