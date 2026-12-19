export function HeliumArtwork({ capacity }: { capacity: string }) {
  return (
    <div className="welcome-helium">
      <svg className="welcome-helium__art" viewBox="0 0 520 232" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="helium-orbit" x2="1" y2="1" gradientUnits="objectBoundingBox">
            <stop stopColor="var(--apx-info)" />
            <stop offset="1" stopColor="var(--apx-accent)" />
          </linearGradient>
          <radialGradient id="helium-halo">
            <stop stopColor="var(--apx-info)" stopOpacity=".22" />
            <stop offset="1" stopColor="var(--apx-info)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="260" cy="116" rx="244" ry="116" fill="url(#helium-halo)" />
        <g fill="none" stroke="url(#helium-orbit)">
          <ellipse cx="260" cy="116" rx="241" ry="63" transform="rotate(-11 260 116)" opacity=".32" />
          <ellipse cx="260" cy="116" rx="212" ry="46" transform="rotate(-11 260 116)" opacity=".18" />
          <path className="welcome-helium__trace" d="M31 154a241 63 -11 0 0 417-43" pathLength="1" />
        </g>
        <g fill="var(--apx-info)" opacity=".65">
          <circle cx="42" cy="141" r="3" />
          <circle cx="471" cy="77" r="2.5" />
          <circle cx="82" cy="53" r="2" />
          <circle cx="425" cy="170" r="2" />
          <path d="M446 44v14m-7-7h14M75 179v10m-5-5h10" fill="none" stroke="currentColor" />
        </g>
        <g transform="translate(122 55) rotate(-15 66 58)">
          <g className="welcome-helium__sheet welcome-helium__sheet--notes">
            <rect className="welcome-helium__paper" width="132" height="116" rx="13" />
            <path className="welcome-helium__ink" d="M21 25h33m-33 20h88M21 59h76M21 73h88M21 87h48" />
          </g>
        </g>
        <g transform="translate(271 51) rotate(14 66 58)">
          <g className="welcome-helium__sheet welcome-helium__sheet--image">
            <rect className="welcome-helium__paper" width="132" height="116" rx="13" />
            <rect className="welcome-helium__plate" x="13" y="13" width="106" height="90" rx="8" />
            <circle cx="93" cy="37" r="8" fill="currentColor" opacity=".7" />
            <path className="welcome-helium__ink" d="m22 87 31-35 20 22 13-13 25 26" />
          </g>
        </g>
        <g transform="translate(186 38)">
          <g className="welcome-helium__sheet welcome-helium__sheet--chat">
            <rect className="welcome-helium__paper" width="148" height="151" rx="17" />
            <path
              className="welcome-helium__plate"
              d="M25 22h72a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8H32l-11 8V30a8 8 0 0 1 4-8Z"
            />
            <path
              className="welcome-helium__plate"
              d="M51 68h68a8 8 0 0 1 8 8v31l-11-7H51a8 8 0 0 1-8-8V76a8 8 0 0 1 8-8Z"
            />
            <path className="welcome-helium__ink" d="M35 38h50m-25 46h51" />
            <path className="welcome-helium__ink" d="M62 126h24" opacity=".5" />
          </g>
        </g>
      </svg>
      <p className="welcome-helium__capacity">{capacity}</p>
    </div>
  );
}
