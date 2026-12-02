/**
 * Runs the tack and gybe advisor on one polar window, so the notification and
 * Ask Skip work from the same numbers.
 */
import { CurrentSailSelection, sailPlansDiffer } from '../guide/current-sail';
import { bearingToPointDeg, haversineNm } from '../logbook/logbook-math';
import { Passage } from '../models/logbook.model';
import { PolarWindowAverages } from '../models/polar.model';
import { SailPlan } from '../models/sail-plan.model';
import { adviseSailPlan } from '../services/sail-plan-advisor';
import { nextPassageMark } from '../services/sail-plan-vmc';
import { TackEvaluation, evaluateTack } from './tack-advisor';

export interface TackWindowContext {
  plan: SailPlan | null;
  selection: CurrentSailSelection;
  position: { lat: number; lon: number } | null;
  passage: Passage | null;
  targetKn: (twaDeg: number, twsKn: number) => number | null;
}

export interface TackWindowResult {
  evaluation: TackEvaluation;
  markName: string;
}

/**
 * Null unless a passage is under way with a mark ahead, and the window has a
 * wind direction, a tack, and a speed. Without a sail plan every angle counts
 * as fitting the sails that are up, so no sail change is ever named.
 */
export function evaluateTackWindow(
  window: PolarWindowAverages,
  context: TackWindowContext,
): TackWindowResult | null {
  const mark = nextPassageMark(context.passage);
  if (!mark) return null;
  const bearingDeg = bearingToPointDeg(context.position, mark);
  if (bearingDeg == null || !context.position) return null;
  if (window.twdDeg == null || window.side == null || window.twsKnots == null || window.twaDeg == null) {
    return null;
  }
  const tws = window.twsKnots;
  const plan = context.plan;
  const sailFor = (twa: number): string => {
    if (!plan) return '';
    const advice = adviseSailPlan(plan, twa, tws, window.polarPct);
    return advice && !advice.empty ? advice.primary : '';
  };
  const sailFits = (twa: number): boolean => {
    if (!plan) return true;
    const recommended = sailFor(twa);
    if (!recommended.trim()) return true;
    return !sailPlansDiffer(context.selection, recommended, plan);
  };
  const evaluation = evaluateTack({
    twdDeg: window.twdDeg,
    twsKn: tws,
    twaDeg: window.twaDeg,
    polarPct: window.polarPct,
    side: window.side,
    current: window.current ?? null,
    bearingDeg,
    distanceNm: haversineNm(context.position, mark),
    targetKn: context.targetKn,
    sailFits,
    sailFor,
  });
  return { evaluation, markName: mark.name };
}
