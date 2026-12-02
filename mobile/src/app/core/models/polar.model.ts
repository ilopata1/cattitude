export interface PolarTable {
  /** True-wind-angle rows in degrees (typically 50–150). */
  twaValues: number[];
  /** True-wind-speed columns in knots (typically 6–28). */
  twsValues: number[];
  /** Target boat speed [twaIdx][twsIdx] in knots. */
  grid: number[][];
}

/** Which tack the boat is on. Wind over the starboard side is starboard tack. */
export type TackSide = 'port' | 'starboard';

/**
 * True wind direction, tack, and current for one sample. Older Signal K
 * plugins do not send these, so each is optional.
 */
export interface CourseSampleFields {
  /** True wind direction, degrees true, where the wind comes from. */
  twdDeg?: number;
  side?: TackSide;
  /** Direction the current flows toward, degrees true. */
  setDeg?: number;
  driftKn?: number;
}

export interface PolarSample extends CourseSampleFields {
  timestamp: number;
  stwKnots: number;
  twsKnots: number;
  twaDeg: number;
  targetKnots: number;
  polarPct: number;
}

/** Which Signal-K boat-speed path is driving polar %. */
export type PolarBoatSpeedSource = 'stw' | 'sog';

export interface PolarLiveState {
  /** Boat speed used for polar % (STW when available, else SOG). */
  stwKnots: number | null;
  /** Which path produced {@link stwKnots}. */
  boatSpeedSource: PolarBoatSpeedSource | null;
  twsKnots: number | null;
  twaDeg: number | null;
  targetKnots: number | null;
  instantPolarPct: number | null;
  lastUpdate: number | null;
  stale: boolean;
}

export const POLAR_WINDOW_MINUTES = [15, 30, 60] as const;

export type PolarWindowMinutes = (typeof POLAR_WINDOW_MINUTES)[number];

/** Rolling means of TWA / TWS / polar % over a Polar window. */
export interface PolarWindowAverages {
  twaDeg: number | null;
  twsKnots: number | null;
  polarPct: number | null;
  sampleCount: number;
  /**
   * Circular mean of the true wind direction. Null unless nearly every sample
   * in the window carries one (an older plugin, or a heading gap).
   */
  twdDeg?: number | null;
  /** The tack of the newest sample in the window. */
  side?: TackSide | null;
  /** Vector mean of the current. Null when the boat does not report it. */
  current?: { setDeg: number; driftKn: number } | null;
}

export type PolarWindowSet = Record<PolarWindowMinutes, PolarWindowAverages>;

export interface PolarCurvePoint {
  twaDeg: number;
  targetKnots: number;
}

/** One second of boat speed and wind, recorded by the Signal K plugin. */
export interface PolarHistorySample extends CourseSampleFields {
  t: number;
  speedKn: number;
  speedSource: PolarBoatSpeedSource;
  twsKn: number;
  twaDeg: number;
}

export interface PolarHistoryResponse {
  now: number;
  retainMs?: number;
  sampleIntervalMs?: number;
  samples: PolarHistorySample[];
}
