import type { Locale } from '@/i18n/config';

/**
 * Simplified drawn map of the service area. No map SDK, no shop address.
 * The coastline and towns are plotted from real coordinates; the coastline is
 * simplified. Same towns as the homepage service-area list.
 */
const WIDTH = 1200;
const HEIGHT = 900;
const PX_PER_LAT = 590;
const PX_PER_LON = PX_PER_LAT * Math.cos((26.3 * Math.PI) / 180);
const point = (lat: number, lon: number): readonly [number, number] => [
  Math.round((lon + 81.25) * PX_PER_LON),
  Math.round((27.06 - lat) * PX_PER_LAT),
];

const coast: readonly (readonly [number, number])[] = [
  [27.2, -80.165],
  [26.944, -80.07],
  [26.705, -80.034],
  [26.545, -80.043],
  [26.46, -80.058],
  [26.336, -80.071],
  [26.258, -80.081],
  [26.12, -80.104],
  [26.01, -80.116],
  [25.9, -80.121],
  [25.762, -80.13],
  [25.75, -80.19],
  [25.72, -80.235],
  [25.62, -80.305],
  [25.53, -80.325],
  [25.4, -80.33],
];
const lake: readonly (readonly [number, number])[] = [
  [27.2, -80.85],
  [27.1, -80.67],
  [26.95, -80.61],
  [26.8, -80.68],
  [26.7, -80.72],
  [26.69, -80.85],
  [26.78, -81.0],
  [26.95, -81.1],
  [27.1, -81.02],
];

const towns: readonly (readonly [string, number, number])[] = [
  ['Jupiter', 26.934, -80.094],
  ['Palm Beach', 26.706, -80.036],
  ['Boca Raton', 26.359, -80.083],
  ['Pompano Beach', 26.238, -80.125],
  ['Fort Lauderdale', 26.122, -80.137],
  ['Hollywood', 26.011, -80.15],
  ['Aventura', 25.957, -80.139],
  ['Miami', 25.762, -80.192],
];

const line = (points: readonly (readonly [number, number])[]) =>
  points.map(([lat, lon]) => point(lat, lon).join(' ')).join(' L');

const copy = {
  en: {
    label:
      'Simplified map of the South Florida coast from Jupiter to Miami, with Fort Lauderdale highlighted as the free-estimate area.',
    free: 'Free estimates',
    note: 'Simplified map. It shows where we work, not a shop address.',
  },
  es: {
    label:
      'Mapa simplificado de la costa del sur de Florida, de Jupiter a Miami, con Fort Lauderdale destacado como zona de presupuestos gratis.',
    free: 'Presupuestos gratis',
    note: 'Mapa simplificado. Muestra dónde trabajamos, no la dirección de un taller.',
  },
} as const;

export function ServiceAreaMap({ locale }: { readonly locale: Locale }) {
  const text = copy[locale];
  return (
    <figure className="mt-6 max-w-3xl" data-testid="service-area-map">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={text.label}
        className="border-border bg-navy-950 block h-auto w-full rounded-[var(--radius-media)] border"
      >
        <path
          d={`M0 0 L${line(coast)} L0 ${HEIGHT + 60} Z`}
          className="fill-navy-800"
        />
        <path d={`M${line(lake)} Z`} className="fill-navy-950" />
        <path
          d={`M${line(coast)}`}
          fill="none"
          strokeWidth="4"
          strokeLinejoin="round"
          className="stroke-silver-500"
        />
        {towns.map(([name, lat, lon], index) => {
          const [x, y] = point(lat, lon);
          const labelY = 84 + index * 105;
          const home = name === 'Fort Lauderdale';
          return (
            <g key={name}>
              <path
                d={`M${x} ${y} L750 ${labelY} L775 ${labelY}`}
                fill="none"
                strokeWidth="2"
                className={home ? 'stroke-electric-500' : 'stroke-silver-500'}
              />
              {home ? (
                <circle
                  cx={x}
                  cy={y}
                  r="26"
                  className="fill-electric-500"
                  fillOpacity="0.3"
                />
              ) : null}
              <circle
                cx={x}
                cy={y}
                r={home ? 12 : 8}
                className={home ? 'fill-electric-500' : 'fill-silver-300'}
              />
              <text
                x="790"
                y={labelY + 13}
                className={
                  home
                    ? 'fill-white text-[44px] font-semibold sm:text-[34px]'
                    : 'fill-silver-300 text-[42px] sm:text-[32px]'
                }
              >
                {name}
              </text>
              {home ? (
                <text
                  x="790"
                  y={labelY + 52}
                  className="fill-silver-300 text-[34px] sm:text-[24px]"
                >
                  {text.free}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <figcaption className="text-text-muted mt-3 text-sm">
        {text.note}
      </figcaption>
    </figure>
  );
}
