// Every layout number of the shell lives here so a re-skin touches one file.

export const LAYOUT = {
  /** The desktop app centres the window's own buttons in this height (apps/desktop, main.ts). */
  topbarH: 42,
  /** On a phone the bar's controls stay big enough for a finger. */
  topbarHCompact: 50,
  /** Chat, panel and app headers. */
  headerH: 56,
  sidebarW: 252,
  sidebarRailW: 52,
  /** The main pane is a card beside the sidebar: its right margin plus its two borders. */
  mainInset: 10,
  /** What the owner may drag the sidebar and the chat list to. */
  sidebarMinW: 200,
  sidebarMaxW: 380,
  listMinW: 240,
  listMaxW: 520,
  /** A folded chat list leaves this strip to open it again. */
  listW: 360,
  listWNarrow: 320,
  panelW: 420,
  panelWNarrow: 360,
  /** What the owner may drag the side panel down to (up to whatever leaves the chat its minimum). */
  panelMinW: 320,
  chatMinW: 360,
  /** The least a floating window takes to push the page aside, and what it keeps clear at its sides. */
  floatMinW: 380,
  floatGap: 24,
  /** The least a page keeps beside what is open at its side, and what both ends give it when they can. */
  pageMinW: 400,
  comfort: 120,
  /** Transcript + composer max width per Settings › Appearance (narrow · medium · wide). */
  transcriptW: { narrow: 640, medium: 760, wide: 980 },
  /** Config modal (overlay padding 32). */
  configW: 1080,
  configH: 760,
  configNavW: 240,
  /** Project screens: content max widths. */
  projectMaxW: 1120,
  teamMaxW: 1180,
  /** Inline widget iframe max height before it scrolls. */
  surfaceMaxH: 900,
} as const;

export const BREAKPOINTS = {
  /** Sidebar shows labels at or above this width, else it is an icon rail (unless the owner unfolds it). */
  sidebarFull: 1320,
  /** Inbox list uses the wide column at or above this width. */
  listWide: 1100,
  /** Below this width the inbox list hides while the side panel is open. */
  panelWide: 1240,
  /** Below this width the side panel floats over the chat instead, and the list stays. */
  panelFloat: 1180,
  /** Chat column width from which the header shows the panel switcher as inline icons (else a dropdown). */
  chatHeaderWide: 720,
  /** Below this width the chat workspace shows one column at a time: the list, the chat or the side panel. */
  compact: 640,
  /** Below this width a floating window takes the whole screen (drawer.css). */
  floatFull: 768,
} as const;

export type Layout = {
  sidebarW: number;
  transcriptW: number;
  rail: boolean;
  listW: number;
  panelW: number;
  /** How wide the owner may drag the side panel. */
  panelMaxW: number;
  /** The side panel floats over the chat (a narrow window) instead of taking a column of its own. */
  panelFloat: boolean;
  /** Chat header shows inline panel icons (true) or one dropdown (false). */
  wideHeader: boolean;
  /** One column at a time (phone width): the chat header gets a back button to the list. */
  compact: boolean;
  /** The floating window's width while it pushes the page aside; 0 when it covers it, or none is open. */
  floatW: number;
  /** The pane beside the page (common/SidePane.tsx) and how wide it may be dragged; 0 when it has no room. */
  workW: number;
  workMaxW: number;
};

/** What is open at the page's side (shell/sideWindows.ts), and whether that page is a chat with its list. */
export type AtSide = { floatW?: number; work?: boolean; page?: boolean };

/**
 * How the room beside the sidebar is shared with what is open at its side: the pane first, then the floating window,
 * each only while the page keeps its minimum. A chat's list may fold for the pane, never for the window alone.
 */
function atSide(width: number, room: number, listW: number, panelOpen: boolean, own: AtSide & { panelW?: number }) {
  const none = { floatW: 0, workW: 0, workMaxW: 0 };
  if (width < BREAKPOINTS.floatFull || (panelOpen && width < BREAKPOINTS.panelFloat)) return none;
  const folded = own.page ? LAYOUT.pageMinW : LAYOUT.chatMinW + (panelOpen ? LAYOUT.panelMinW : 0);
  const float = own.floatW ? LAYOUT.floatMinW + LAYOUT.floatGap : 0;
  const workMaxW = own.work ? Math.max(0, room - folded - float) : 0;
  const wantsW = own.panelW || Math.min(LAYOUT.panelW, workMaxW - LAYOUT.comfort);
  const workW = workMaxW < LAYOUT.panelMinW ? 0 : Math.min(workMaxW, Math.max(LAYOUT.panelMinW, wantsW));
  const least = own.page || panelOpen || workW ? folded : folded + listW;
  const left = room - workW - least - LAYOUT.floatGap;
  const floatW =
    own.floatW && left >= LAYOUT.floatMinW
      ? Math.min(own.floatW, Math.max(LAYOUT.floatMinW, left - LAYOUT.comfort))
      : 0;
  return { floatW, workW, workMaxW: workW ? workMaxW : 0 };
}

/** Column widths for a viewport width, following the design's breakpoints. */
export function computeLayout(
  width: number,
  panelOpen: boolean,
  chatShown: boolean,
  transcript: keyof typeof LAYOUT.transcriptW = "medium",
  own: {
    sidebarW?: number;
    sidebarCollapsed?: boolean;
    sidebarOpen?: boolean;
    listW?: number;
    panelW?: number;
    panelWide?: boolean;
  } & AtSide = {},
): Layout {
  const compact = width < BREAKPOINTS.compact;
  // A phone always keeps the rail: an open sidebar would leave the chat no room.
  const rail = compact || Boolean(own.sidebarCollapsed) || (width < BREAKPOINTS.sidebarFull && !own.sidebarOpen);
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  const sidebarW = rail
    ? LAYOUT.sidebarRailW
    : own.sidebarW
      ? clamp(own.sidebarW, LAYOUT.sidebarMinW, LAYOUT.sidebarMaxW)
      : LAYOUT.sidebarW;
  const ownListW = own.listW ? clamp(own.listW, LAYOUT.listMinW, LAYOUT.listMaxW) : 0;
  const defaultListW = width >= BREAKPOINTS.listWide ? LAYOUT.listW : LAYOUT.listWNarrow;
  const whole = width - sidebarW - LAYOUT.mainInset;
  const side = atSide(width, whole, ownListW || defaultListW, panelOpen, own);
  const taken = side.workW + (side.floatW && side.floatW + LAYOUT.floatGap);
  // What the columns beside the sidebar share.
  const room = whole - taken;
  const narrow = width - taken < BREAKPOINTS.panelWide;
  const panelMaxW = Math.max(LAYOUT.panelMinW, room - LAYOUT.chatMinW);
  // Wide: half of what the list leaves (it hides), never under the usual width. A dragged width wins over both.
  const panelW = compact
    ? room
    : own.panelWide
      ? Math.max(LAYOUT.panelW, Math.min(Math.round(room / 2), room - LAYOUT.chatMinW))
      : own.panelW
        ? clamp(own.panelW, LAYOUT.panelMinW, panelMaxW)
        : narrow
          ? Math.min(LAYOUT.panelWNarrow, panelMaxW)
          : LAYOUT.panelW;
  const panelFloat = !compact && !own.panelWide && width < BREAKPOINTS.panelFloat && panelOpen && chatShown;
  if (panelFloat) {
    const listW = ownListW || defaultListW;
    return {
      rail,
      sidebarW,
      transcriptW: LAYOUT.transcriptW[transcript],
      listW,
      panelW: own.panelW
        ? clamp(own.panelW, Math.min(LAYOUT.panelMinW, room - listW), room - listW)
        : Math.min(LAYOUT.panelWNarrow, room - listW),
      panelMaxW: room - listW,
      panelFloat,
      wideHeader: room - listW >= BREAKPOINTS.chatHeaderWide,
      compact,
      ...side,
    };
  }
  // A panel dragged wide enough to squeeze the chat under its minimum folds the list away, like the wide toggle.
  const crowded = room - panelW - (ownListW || defaultListW) < LAYOUT.chatMinW;
  const hideList = panelOpen
    ? (narrow || Boolean(own.panelWide) || (Boolean(own.panelW) && crowded)) && chatShown
    : side.workW > 0 && room - (ownListW || defaultListW) < LAYOUT.chatMinW;
  const listW = compact ? room : hideList ? 0 : ownListW || defaultListW;
  const chatW = room - listW - (panelOpen ? panelW : 0);
  return {
    rail,
    sidebarW,
    transcriptW: LAYOUT.transcriptW[transcript],
    listW,
    panelW,
    panelMaxW,
    panelFloat: false,
    wideHeader: !compact && chatW >= BREAKPOINTS.chatHeaderWide,
    compact,
    ...side,
  };
}

/** Exposes the numbers as CSS custom properties on the shell root (app.css reads them). */
export function layoutVars(l: Layout): Record<string, string> {
  return {
    "--shell-topbar-h": `${l.compact ? LAYOUT.topbarHCompact : LAYOUT.topbarH}px`,
    "--shell-header-h": `${LAYOUT.headerH}px`,
    "--shell-sidebar-w": `${l.sidebarW}px`,
    "--shell-main-inset": `${LAYOUT.mainInset}px`,
    "--shell-list-w": `${l.listW}px`,
    "--shell-panel-w": `${l.panelW}px`,
    "--shell-work-w": `${l.workW}px`,
    ...(l.floatW && {
      "--shell-float-w": `${l.floatW}px`,
      "--shell-pushed-w": `${l.floatW + LAYOUT.floatGap}px`,
    }),
    "--shell-chat-min-w": l.compact ? "0px" : `${LAYOUT.chatMinW}px`,
    "--shell-transcript-w": `${l.transcriptW}px`,
    "--shell-project-max-w": `${LAYOUT.projectMaxW}px`,
    "--shell-team-max-w": `${LAYOUT.teamMaxW}px`,
  };
}
