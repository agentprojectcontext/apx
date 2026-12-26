import { Animated } from "react-native";

// Hardware boundaries absent in Jest's process; app state and media decisions remain real.
jest.mock("expo", () => ({
  ...jest.requireActual("expo"),
  isRunningInExpoGo: () => false,
}));

jest.mock("expo-audio", () => ({
  createAudioPlayer: jest.fn(() => ({
    currentTime: 0,
    playing: false,
    play: jest.fn(),
    pause: jest.fn(),
    seekTo: jest.fn().mockResolvedValue(undefined),
    remove: jest.fn(),
  })),
}));

jest.mock("expo-constants", () => {
  const actual = jest.requireActual("expo-constants");
  return {
    ...actual,
    default: { ...actual.default, executionEnvironment: "standalone", appOwnership: "standalone" },
  };
});

// A WebView needs the native browser; tests read its props (the document, the bridge) on a plain view.
jest.mock("react-native-webview", () => {
  const { forwardRef, createElement, useImperativeHandle } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  const WebView = forwardRef((props: object, ref: unknown) => {
    useImperativeHandle(ref, () => ({ injectJavaScript: jest.fn() }));
    return createElement(View, props);
  });
  return { WebView };
});

jest.mock("expo-screen-orientation", () => ({
  Orientation: { PORTRAIT_UP: 1, PORTRAIT_DOWN: 2, LANDSCAPE_LEFT: 3, LANDSCAPE_RIGHT: 4 },
  OrientationLock: { PORTRAIT_UP: 3, LANDSCAPE: 5 },
  unlockAsync: jest.fn().mockResolvedValue(undefined),
  lockAsync: jest.fn().mockResolvedValue(undefined),
  getOrientationAsync: jest.fn().mockResolvedValue(1),
}));

// The phone's animation driver tells JS the value it ended on; the one React Native fakes for tests does not, and what
// moved would stay where it started. The product asks for that driver, and the tests run the same moves in JS.
for (const kind of ["timing", "spring"] as const) {
  const real = Animated[kind] as unknown as (value: unknown, config: object) => Animated.CompositeAnimation;
  Object.defineProperty(Animated, kind, {
    configurable: true,
    writable: true,
    value: (value: unknown, config: object) => real(value, { ...config, useNativeDriver: false }),
  });
}

// One that never ends stays still: moved in JS, a computer slower than its frames would never get to the test itself.
const loop = Animated.loop;
Object.defineProperty(Animated, "loop", {
  configurable: true,
  writable: true,
  value: (animation: Animated.CompositeAnimation, config?: Animated.LoopAnimationConfig) =>
    (config?.iterations ?? -1) >= 0 ? loop(animation, config) : { start() {}, stop() {}, reset() {} },
});
