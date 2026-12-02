/** Inclusive lower bound, exclusive upper bound except the last band which is inclusive of `to`. */
export interface WindBand {
  from: number;
  to: number;
}

export interface SailPlanCell {
  /** Default recommendation for this TWA × TWS band (free text, e.g. "Main + jib"). */
  primary: string;
  /** Other valid combinations when the call is close. */
  alternatives: string[];
  /** Optional seamanship note for this cell. */
  notes?: string;
  /** Combinations to avoid in this band. */
  avoid?: string;
}

export interface HeavyWeatherPlan {
  enabled: boolean;
  /** TWS at or above which this overlay replaces the main grid. */
  twsFrom: number;
  twaCuts: number[];
  cells: SailPlanCell[];
}

export interface SailPlan {
  name: string;
  /** Inventory of sails this vessel actually carries. */
  sails: string[];
  /** Sorted TWA cutovers in degrees, including start and end (typically 0 … 180). */
  twaCuts: number[];
  /** Sorted TWS cutovers in knots, including start and end of the last normal column. */
  twsCuts: number[];
  /** cells[twaBandIndex][twsBandIndex] */
  cells: SailPlanCell[][];
  heavyWeather: HeavyWeatherPlan;
  notes?: string;
}

export type VmcMode = 'direct' | 'upwind' | 'downwind' | 'split';

/** How a passage changed where the chart was read. */
export interface VmcChoice {
  markName: string;
  /** True wind angle the boat would sail pointing straight at the mark, 0 to 180. */
  markOffWindDeg: number;
  /** True wind angle with the best VMC inside the polar. The chart is read here. */
  sailTwaDeg: number;
  /** The other leg's angle, when the best course has two. Equal to sailTwaDeg otherwise. */
  otherTwaDeg: number;
  /** Polar speed made good toward the mark, counting both legs. */
  vmcKn: number;
  /**
   * direct: lay the mark. upwind: the mark is too close to the wind, so tack.
   * downwind: sail hotter than the mark and gybe. split: two legs on the same
   * tack, where the polar dips at the mark angle.
   */
  mode: VmcMode;
}

export interface SailAdvice {
  primary: string;
  alternatives: string[];
  notes?: string;
  avoid?: string;
  twaBand: WindBand;
  twsBand: WindBand;
  heavyWeather: boolean;
  nearCrossover: boolean;
  crossoverHint?: string;
  performanceHint?: string;
  /** Set while a passage is active and the chart was read at the best VMC angle. */
  course?: VmcChoice & { hint: string };
  empty: boolean;
}

export function emptyCell(): SailPlanCell {
  return { primary: '', alternatives: [] };
}

export function cloneCell(cell: SailPlanCell | undefined): SailPlanCell {
  if (!cell) return emptyCell();
  return {
    primary: cell.primary,
    alternatives: [...(cell.alternatives ?? [])],
    notes: cell.notes,
    avoid: cell.avoid,
  };
}

export function bandsFromCuts(cuts: number[]): WindBand[] {
  const sorted = [...cuts].filter(n => Number.isFinite(n)).sort((a, b) => a - b);
  const bands: WindBand[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i + 1] > sorted[i]) {
      bands.push({ from: sorted[i], to: sorted[i + 1] });
    }
  }
  return bands;
}

export function formatBand(band: WindBand, unit: string): string {
  return `${band.from}–${band.to} ${unit}`;
}
