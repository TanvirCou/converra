/** A delivery route through a made-up town. */
export const ROUTE_PATH =
  "M 90 560 C 180 520 210 440 300 430 S 430 500 520 450 S 640 300 760 320 S 900 420 1010 340 S 1120 190 1180 150";
export const ROUTE_STOPS = [
  { x: 300, y: 430 },
  { x: 520, y: 450 },
  { x: 760, y: 320 },
  { x: 1010, y: 340 },
];

const ROADS = [
  "M 0 250 C 220 230 330 300 520 260 S 900 120 1200 170",
  "M 0 420 C 160 400 260 360 420 380 S 760 520 1200 470",
  "M 0 640 C 260 600 480 660 700 600 S 1040 580 1200 640",
  "M 180 0 C 200 180 150 330 220 480 S 300 700 280 800",
  "M 440 0 C 420 160 500 280 470 420 S 430 660 480 800",
  "M 700 0 C 720 140 660 260 700 400 S 760 640 720 800",
  "M 960 0 C 930 180 1010 300 960 460 S 980 660 1000 800",
];
const LANES = [
  "M 220 480 L 420 380 M 330 300 L 440 180 M 520 260 L 640 420",
  "M 700 400 L 860 500 M 700 200 L 900 250 M 960 300 L 1140 290",
  "M 470 420 L 700 600 M 60 330 L 210 420 M 840 90 L 960 260",
  "M 280 610 L 470 540 M 980 560 L 1120 470 M 90 180 L 190 330",
];

/**
 * The street map behind the site's glass. Decorative: the route and the stops
 * carry `data-*` hooks so a scene can draw them.
 */
export function TerritoryMap({
  className = "",
  route = false,
}: {
  className?: string;
  route?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 1200 800"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      strokeLinecap="round"
      aria-hidden="true"
      className={`pointer-events-none ${className}`}
    >
      {/* River */}
      <path
        d="M -20 90 C 160 130 240 60 380 110 S 620 60 780 80 S 1040 20 1220 60"
        className="stroke-brand-300/45 dark:stroke-brand-800/60"
        strokeWidth="46"
      />
      <g className="stroke-white dark:stroke-brand-900" strokeWidth="15">
        {ROADS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <g className="stroke-white/80 dark:stroke-brand-900/80" strokeWidth="6">
        {LANES.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      {route && (
        <>
          <path
            data-route
            d={ROUTE_PATH}
            pathLength={1}
            className="stroke-brand-600 dark:stroke-brand-400"
            strokeWidth="6"
          />
          {ROUTE_STOPS.map((stop) => (
            <g key={stop.x} transform={`translate(${stop.x} ${stop.y})`}>
              <g data-stop>
                <circle r="17" className="fill-marigold-400/30" />
                <circle
                  r="9"
                  className="fill-marigold-400 stroke-white dark:stroke-brand-950"
                  strokeWidth="3.5"
                />
              </g>
            </g>
          ))}
        </>
      )}
    </svg>
  );
}
