/**
 * Tack and gybe advisor.
 *
 * For each tack, searches the true wind angles the sails that are up cover and
 * takes the one with the best predicted VMC toward the next mark. If the mark
 * can be laid, that is the course to it. The best on the present tack is then
 * compared with the best on the other tack. Both sides are predicted the same
 * way (polar target × the boat's own polar %, plus the measured current), so
 * sailing below polar does not by itself argue for a tack, and a poorly steered
 * present tack is not mistaken for a reason to leave it.
 *
 * If the other tack only pays with a different sail, the advice says which
 * sail (a combined tack and sail change). That gain is weighed against the best
 * the present tack could do with any sail, so a sail change alone is not sold
 * as a tack.
 *
 * Land, traffic, and tidal gates are not known here.
 */
import {
  TACK_GAIN_MIN_FRACTION,
  TACK_GAIN_MIN_KN,
  TACK_MIN_DISTANCE_NM,
  TACK_TWA_MAX_DEG,
  TACK_TWA_MIN_DEG,
} from '../coach/coach-settings';
import { TackSide } from '../models/polar.model';

export type TackManeuver = 'tack' | 'gybe';

export interface TackAdvisorInput {
  /** True wind direction, degrees true, where the wind comes from. */
  twdDeg: number;
  twsKn: number;
  /** Present true wind angle off the bow, 0–180. */
  twaDeg: number;
  /** Mean polar percent. Null treats the boat as on polar. */
  polarPct: number | null;
  side: TackSide;
  current: { setDeg: number; driftKn: number } | null;
  /** Bearing to the next mark, degrees true. */
  bearingDeg: number;
  distanceNm: number | null;
  targetKn: (twaDeg: number, twsKn: number) => number | null;
  /** True when the sails that are up are the plan's choice at this angle. */
  sailFits: (twaDeg: number) => boolean;
  /** The plan's sail at this angle, for a combined warning. */
  sailFor: (twaDeg: number) => string;
}

export interface TackAdvice {
  maneuver: TackManeuver;
  toSide: TackSide;
  /** Heading to steer after the manoeuvre, degrees true. */
  headingDeg: number;
  twaDeg: number;
  /** Best VMC the present tack can make, knots. */
  vmcNowKn: number;
  /** VMC on the new heading, knots. */
  vmcNewKn: number;
  gainKn: number;
  /** The sail the new heading needs, or null when the sails that are up already fit. */
  sailChange: string | null;
}

export interface TackEvaluation {
  advice: TackAdvice | null;
  /** Best gain the other tack offers, knots, for re-arming. Null when it cannot be worked out. */
  gainKn: number | null;
}

interface Best {
  twaDeg: number;
  headingDeg: number;
  vmcKn: number;
}

/** Polar percent is clamped to this range so a bad log reading cannot swing the advice. */
const POLAR_FRACTION_MIN = 0.5;
const POLAR_FRACTION_MAX = 1.2;

export function evaluateTack(input: TackAdvisorInput): TackEvaluation {
  const none: TackEvaluation = { advice: null, gainKn: null };
  if (![input.twdDeg, input.twsKn, input.twaDeg, input.bearingDeg].every(Number.isFinite)) return none;
  if (input.distanceNm != null && input.distanceNm < TACK_MIN_DISTANCE_NM) return none;

  const fraction = input.polarPct != null && Number.isFinite(input.polarPct)
    ? clamp(input.polarPct / 100, POLAR_FRACTION_MIN, POLAR_FRACTION_MAX)
    : 1;
  const other: TackSide = input.side === 'port' ? 'starboard' : 'port';
  const best = (side: TackSide, fits: boolean) => bestOnTack(input, side, fraction, fits);

  const nowFit = best(input.side, true);
  const nowAny = best(input.side, false);
  const newFit = best(other, true);
  const newAny = best(other, false);

  const gains: number[] = [];
  let advice: TackAdvice | null = null;

  if (nowFit && newFit) {
    const gain = newFit.vmcKn - nowFit.vmcKn;
    gains.push(gain);
    if (passes(gain, nowFit.vmcKn)) {
      advice = toAdvice(input, other, nowFit, newFit, null);
    }
  }
  if (nowAny && newAny) {
    const gain = newAny.vmcKn - nowAny.vmcKn;
    gains.push(gain);
    if (!advice && passes(gain, nowAny.vmcKn) && !input.sailFits(newAny.twaDeg)) {
      const sail = input.sailFor(newAny.twaDeg).trim();
      if (sail) advice = toAdvice(input, other, nowAny, newAny, sail);
    }
  }
  if (!gains.length) return none;
  return { advice, gainKn: round1(Math.max(...gains)) };
}

/** Steer this heading to sail `twaDeg` off the wind on `side`. */
export function headingForTack(twdDeg: number, twaDeg: number, side: TackSide): number {
  return wrap360(side === 'starboard' ? twdDeg - twaDeg : twdDeg + twaDeg);
}

/** A turn through the wind is a tack; a turn away from it is a gybe. */
export function maneuverFor(fromTwaDeg: number, toTwaDeg: number): TackManeuver {
  return (fromTwaDeg + toTwaDeg) / 2 < 90 ? 'tack' : 'gybe';
}

function passes(gainKn: number, baseKn: number): boolean {
  return gainKn > TACK_GAIN_MIN_KN && gainKn >= TACK_GAIN_MIN_FRACTION * Math.abs(baseKn);
}

function toAdvice(
  input: TackAdvisorInput,
  toSide: TackSide,
  now: Best,
  next: Best,
  sailChange: string | null,
): TackAdvice {
  return {
    maneuver: maneuverFor(input.twaDeg, next.twaDeg),
    toSide,
    headingDeg: Math.round(next.headingDeg) % 360,
    twaDeg: next.twaDeg,
    vmcNowKn: round1(now.vmcKn),
    vmcNewKn: round1(next.vmcKn),
    gainKn: round1(next.vmcKn - now.vmcKn),
    sailChange,
  };
}

function bestOnTack(
  input: TackAdvisorInput,
  side: TackSide,
  fraction: number,
  sailsMustFit: boolean,
): Best | null {
  let best: Best | null = null;
  for (let twa = TACK_TWA_MIN_DEG; twa <= TACK_TWA_MAX_DEG; twa += 1) {
    if (sailsMustFit && !input.sailFits(twa)) continue;
    const target = input.targetKn(twa, input.twsKn);
    if (target == null || !(target > 0)) continue;
    const headingDeg = headingForTack(input.twdDeg, twa, side);
    const vmcKn = madeGood(target * fraction, headingDeg, input.current, input.bearingDeg);
    if (!best || vmcKn > best.vmcKn) best = { twaDeg: twa, headingDeg, vmcKn };
  }
  return best;
}

/** Speed over ground toward the mark: boat through the water plus the current. */
function madeGood(
  speedKn: number,
  headingDeg: number,
  current: { setDeg: number; driftKn: number } | null,
  bearingDeg: number,
): number {
  let east = speedKn * Math.sin(toRad(headingDeg));
  let north = speedKn * Math.cos(toRad(headingDeg));
  if (current && Number.isFinite(current.setDeg) && Number.isFinite(current.driftKn)) {
    east += current.driftKn * Math.sin(toRad(current.setDeg));
    north += current.driftKn * Math.cos(toRad(current.setDeg));
  }
  return east * Math.sin(toRad(bearingDeg)) + north * Math.cos(toRad(bearingDeg));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function wrap360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

const SIDE_LABEL: Record<TackSide, string> = { port: 'port', starboard: 'starboard' };

/**
 * "Tack onto port: VMC to Bequia about 6.2 kt against 5.4 kt now. Steer about 215°M."
 * `headingText` is the heading already formatted for display.
 */
export function tackAdviceText(advice: TackAdvice, markName: string, headingText: string): string {
  const verb = advice.maneuver === 'tack' ? 'Tack' : 'Gybe';
  const sail = advice.sailChange ? ` and change to ${advice.sailChange}` : '';
  const mark = markName.trim() ? ` to ${markName.trim()}` : '';
  return `${verb} onto ${SIDE_LABEL[advice.toSide]}${sail}: VMC${mark} about ${advice.vmcNewKn.toFixed(1)} kt `
    + `against ${advice.vmcNowKn.toFixed(1)} kt now. Steer about ${headingText}.`;
}
