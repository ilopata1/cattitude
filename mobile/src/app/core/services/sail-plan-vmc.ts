/**
 * Sail plan advice from VMC while a passage is active.
 *
 * The sail plan chart says which sails suit a true wind angle and speed. With
 * no passage, the chart is read at the angle the boat has been sailing. With a
 * passage under way, it is read at the angle that gives the best VMC toward the
 * next mark instead, so the advice answers "which sails for the angle we should
 * be sailing", not "which sails for the angle we happen to be on".
 *
 * The polar is one curve for the boat, not one per sail, so it cannot score a
 * sail that is not up. It is used only to find the best VMC angle. The chart
 * then picks the sails for that angle.
 */
import { LiveReading, Passage } from '../models/logbook.model';
import { VmcChoice, VmcMode } from '../models/sail-plan.model';
import { bearingDeg, haversineNm, passageDestination, passageIsActive } from '../logbook/logbook-math';

/** Search step across the polar, degrees. */
export const VMC_SEARCH_STEP_DEG = 1;
/** Within this of the mark angle, the best course is to sail straight at the mark. */
export const VMC_DIRECT_TOLERANCE_DEG = 2;
/**
 * A best angle that moves further than this from the last one is a jump, which
 * happens on a polar with two near-equal routes. The last angle is kept while
 * the best course that uses it is still within {@link VMC_KEEP_FRACTION} of the new best.
 */
export const VMC_JUMP_DEG = 10;
export const VMC_KEEP_FRACTION = 0.03;
/** Inside this, the bearing to the mark is too unstable to use. */
const MARK_MIN_NM = 0.05;

export interface PassageMark {
  name: string;
  lat: number;
  lon: number;
}

export interface SailCourse {
  markName: string;
  /** True bearing from the boat to the mark. */
  bearingDeg: number;
  /** True wind direction (where the wind comes from), averaged. */
  twdDeg: number;
}

export type TargetSpeed = (twaDeg: number, twsKnots: number) => number | null;

/**
 * Next mark of an active passage: the first waypoint not yet marked passed,
 * in the order the crew entered them, or the destination once every waypoint is passed.
 * Null when no passage is under way.
 */
export function nextPassageMark(passage: Passage | null): PassageMark | null {
  if (!passage || !passageIsActive(passage)) return null;
  const waypoint = passage.waypoints.find(item => !item.passedAt
    && Number.isFinite(item.lat) && Number.isFinite(item.lon));
  if (waypoint) return { name: waypoint.name || 'next waypoint', lat: waypoint.lat, lon: waypoint.lon };
  const destination = passageDestination(passage);
  if (!destination) return null;
  return { name: passage.destinationName || 'destination', ...destination };
}

/** Course to the next mark, or null when there is no passage, position, or wind direction. */
export function sailCourse(
  passage: Passage | null,
  position: { lat: number; lon: number } | null,
  twdDeg: number | null,
): SailCourse | null {
  const mark = nextPassageMark(passage);
  if (!mark || !position || twdDeg == null || !Number.isFinite(twdDeg)) return null;
  if (haversineNm(position, mark) < MARK_MIN_NM) return null;
  const bearing = bearingDeg(position, mark);
  if (!Number.isFinite(bearing)) return null;
  return { markName: mark.name, bearingDeg: bearing, twdDeg: wrap360(twdDeg) };
}

/** Angle between the wind and the bearing to the mark, 0 (dead upwind) to 180 (dead downwind). */
export function markOffWindDeg(bearing: number, twdDeg: number): number {
  return Math.abs(wrapSigned180(bearing - twdDeg));
}

export interface VmcLegs {
  /** The angle sailed for most of the time, 0 to 180. The chart is read here. */
  twaDeg: number;
  /** The other leg's angle. Equal to twaDeg when the mark is laid or the legs mirror each other. */
  otherTwaDeg: number;
  /** True when the two legs are on opposite tacks or gybes. */
  oppositeTacks: boolean;
  /** Speed made good toward the mark, legs and all. */
  vmcKn: number;
}

/**
 * Fastest way to a mark `markAngle` degrees off the wind, searched across the
 * polar's own angle range. The polar is not extrapolated past its rows.
 *
 * A course to a fixed mark is at most two legs, one either side of the mark,
 * so this scores pairs of headings by the speed their average makes toward the
 * mark. Scoring one heading alone would favour footing off below the mark and
 * never count the time spent coming back up to it.
 *
 * `previousTwaDeg` is the last answer for the same window; see {@link VMC_JUMP_DEG}.
 */
export function bestVmcLegs(
  markAngle: number,
  twsKnots: number,
  target: TargetSpeed,
  range: { min: number; max: number },
  previousTwaDeg: number | null = null,
): VmcLegs | null {
  if (!Number.isFinite(markAngle) || !Number.isFinite(twsKnots)) return null;
  const mark = Math.min(180, Math.abs(markAngle));
  const markRad = (mark * Math.PI) / 180;
  const ux = Math.cos(markRad);
  const uy = Math.sin(markRad);

  const angles: number[] = [];
  for (let twa = range.min; twa <= range.max + 1e-9; twa += VMC_SEARCH_STEP_DEG) {
    angles.push(Math.min(twa, range.max));
  }
  if (mark > range.min && mark < range.max && !angles.includes(mark)) angles.push(mark);

  /** Signed heading off the wind: positive on the mark's side, negative on the other tack. */
  const legs: { signed: number; x: number; y: number }[] = [];
  for (const twa of angles) {
    const speed = target(twa, twsKnots);
    if (speed == null || !Number.isFinite(speed) || speed <= 0) continue;
    for (const signed of twa === 0 || twa === 180 ? [twa] : [twa, -twa]) {
      const rad = (signed * Math.PI) / 180;
      legs.push({ signed, x: speed * Math.cos(rad), y: speed * Math.sin(rad) });
    }
  }
  if (!legs.length) return null;

  const along = (x: number, y: number) => x * ux + y * uy;
  const across = (x: number, y: number) => -x * uy + y * ux;

  let best: VmcLegs | null = null;
  let bestWithPrevious: VmcLegs | null = null;
  const offer = (candidate: VmcLegs) => {
    if (!best || candidate.vmcKn > best.vmcKn + 1e-9) best = candidate;
    if (previousTwaDeg != null && Math.abs(candidate.twaDeg - previousTwaDeg) < 0.5) {
      if (!bestWithPrevious || candidate.vmcKn > bestWithPrevious.vmcKn + 1e-9) bestWithPrevious = candidate;
    }
  };

  for (let i = 0; i < legs.length; i++) {
    const one = legs[i];
    const oneAcross = across(one.x, one.y);
    if (Math.abs(oneAcross) < 1e-9 && along(one.x, one.y) > 0) {
      const twa = Math.abs(one.signed);
      offer({ twaDeg: twa, otherTwaDeg: twa, oppositeTacks: false, vmcKn: along(one.x, one.y) });
    }
    for (let j = i + 1; j < legs.length; j++) {
      const two = legs[j];
      const twoAcross = across(two.x, two.y);
      // The legs must straddle the line to the mark.
      if (oneAcross * twoAcross >= 0) continue;
      const t = oneAcross / (oneAcross - twoAcross);
      const x = one.x + t * (two.x - one.x);
      const y = one.y + t * (two.y - one.y);
      const vmc = along(x, y);
      if (!(vmc > 0)) continue;
      const main = t > 0.5 ? two : one;
      const other = t > 0.5 ? one : two;
      offer({
        twaDeg: Math.abs(main.signed),
        otherTwaDeg: Math.abs(other.signed),
        oppositeTacks: Math.sign(one.signed) !== Math.sign(two.signed),
        vmcKn: vmc,
      });
    }
  }
  // The search assigns these inside a closure, which TypeScript does not follow.
  const found = best as VmcLegs | null;
  const kept = bestWithPrevious as VmcLegs | null;
  if (!found) return null;
  if (kept && previousTwaDeg != null && Math.abs(previousTwaDeg - found.twaDeg) > VMC_JUMP_DEG
    && kept.vmcKn >= found.vmcKn * (1 - VMC_KEEP_FRACTION)) {
    // Stay on the course the crew was already told about.
    return kept;
  }
  return found;
}

export function chooseVmcAngle(
  course: SailCourse,
  twsKnots: number,
  target: TargetSpeed,
  range: { min: number; max: number },
  previousTwaDeg: number | null = null,
): VmcChoice | null {
  const markAngle = markOffWindDeg(course.bearingDeg, course.twdDeg);
  const legs = bestVmcLegs(markAngle, twsKnots, target, range, previousTwaDeg);
  if (!legs) return null;
  const gap = legs.twaDeg - markAngle;
  let mode: VmcMode;
  if (Math.abs(gap) <= VMC_DIRECT_TOLERANCE_DEG) mode = 'direct';
  else if (!legs.oppositeTacks) mode = 'split';
  else mode = gap > 0 ? 'upwind' : 'downwind';
  return {
    markName: course.markName,
    markOffWindDeg: markAngle,
    sailTwaDeg: legs.twaDeg,
    otherTwaDeg: legs.otherTwaDeg,
    vmcKn: legs.vmcKn,
    mode,
  };
}

/** One sentence for the Polar page. */
export function formatVmcHint(choice: VmcChoice): string {
  const best = Math.round(choice.sailTwaDeg);
  const mark = Math.round(choice.markOffWindDeg);
  const vmc = choice.vmcKn.toFixed(1);
  switch (choice.mode) {
    case 'direct':
      return `Passage to ${choice.markName}: the mark is ${mark}° off the wind, so the plan is read at ${best}° TWA (VMC ${vmc} kn).`;
    case 'upwind':
      return `Passage to ${choice.markName}: the mark is ${mark}° off the wind, so tack. Best VMC is at ${best}° TWA (${vmc} kn) and the plan is read there.`;
    case 'downwind':
      return `Passage to ${choice.markName}: the mark is ${mark}° off the wind. Best VMC is hotter, at ${best}° TWA (${vmc} kn), so gybe and read the plan there.`;
    case 'split':
      return `Passage to ${choice.markName}: the mark is ${mark}° off the wind. Best VMC (${vmc} kn) is mostly at ${best}° TWA with some at ${Math.round(choice.otherTwaDeg)}°, so the plan is read at ${best}°.`;
  }
}

/**
 * True wind direction from one live reading: the direction Signal K sends, or
 * heading plus signed true wind angle when the direction is missing.
 * Null when neither is fresh.
 */
export function readingTwdDeg(reading: LiveReading, nowMs: number, freshMs = 30_000): number | null {
  const fresh = (key: string) => {
    const at = reading.seen[key];
    return at != null && nowMs - at <= freshMs;
  };
  if (reading.twdDeg != null && Number.isFinite(reading.twdDeg) && fresh('twd')) {
    return wrap360(reading.twdDeg);
  }
  if (reading.headingTrueDeg != null && reading.twaDeg != null && fresh('heading') && fresh('twa')) {
    const twd = reading.headingTrueDeg + reading.twaDeg;
    return Number.isFinite(twd) ? wrap360(twd) : null;
  }
  return null;
}

export function circularMeanDeg(degrees: readonly number[]): number | null {
  if (!degrees.length) return null;
  let sin = 0;
  let cos = 0;
  for (const degree of degrees) {
    const rad = (degree * Math.PI) / 180;
    sin += Math.sin(rad);
    cos += Math.cos(rad);
  }
  if (Math.hypot(sin, cos) < 1e-9) return null;
  return wrap360((Math.atan2(sin, cos) * 180) / Math.PI);
}

function wrap360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function wrapSigned180(deg: number): number {
  const wrapped = wrap360(deg);
  return wrapped > 180 ? wrapped - 360 : wrapped;
}
