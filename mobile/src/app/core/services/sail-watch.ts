import { SAIL_ALERT_MIN_GAP_MS, TACK_REARM_KN, TACK_REPEAT_MS } from '../coach/coach-settings';
import { normalizeSailConfiguration } from '../guide/current-sail';
import { PolarWindowMinutes } from '../models/polar.model';
import { TackAdvice, TackEvaluation } from '../nav/tack-advisor';

export interface SailWindowSnapshot {
  minutes: PolarWindowMinutes;
  covered: boolean;
  sailsDiffer: boolean;
  recommendedKey: string;
}

export interface SailWindowDecision {
  minutes: PolarWindowMinutes;
  notify: boolean;
  /** Null once this window's recommendation matches the sails that are up. */
  remembered: string | null;
}

/**
 * Each window decides on its own. A shorter window that already notified, or
 * that currently matches, does not silence a longer one. An uncovered window
 * keeps its memory so a brief gap does not send the same alert again.
 * The remembered value is the recommended sail plan. A new plan notifies
 * even when the only difference is a number, such as reef 1 and reef 2.
 * That repeat check belongs to the gust warning, not to a sail change.
 */
export function decideSailWindows(
  windows: readonly SailWindowSnapshot[],
  remembered: ReadonlyMap<PolarWindowMinutes, string | null>,
): SailWindowDecision[] {
  return windows.map(window => {
    const previous = remembered.get(window.minutes) ?? null;
    if (!window.covered) {
      return { minutes: window.minutes, notify: false, remembered: previous };
    }
    if (!window.sailsDiffer) {
      return { minutes: window.minutes, notify: false, remembered: null };
    }
    if (previous === window.recommendedKey) {
      return { minutes: window.minutes, notify: false, remembered: previous };
    }
    return { minutes: window.minutes, notify: true, remembered: window.recommendedKey };
  });
}

/** Advice already sent for one window: what it said and when. */
export interface TackMemory {
  key: string;
  at: number;
}

export interface TackWindowSnapshot {
  minutes: PolarWindowMinutes;
  covered: boolean;
  /** Null when the window lacks wind direction, a mark, or a polar. */
  evaluation: TackEvaluation | null;
}

export interface TackWindowDecision {
  minutes: PolarWindowMinutes;
  notify: boolean;
  remembered: TackMemory | null;
}

/** Same side and same sail is the same advice. */
export function tackAdviceKey(advice: TackAdvice): string {
  return `${advice.toSide}|${normalizeSailConfiguration(advice.sailChange)}`;
}

/**
 * Each window decides on its own, like the sail windows. Advice is sent once.
 * It is armed again when the gain falls below `TACK_REARM_KN`, when it is still
 * standing after `TACK_REPEAT_MS`, or when it changes (after a tack the advice
 * to tack back is new advice). An uncovered window keeps its memory.
 */
export function decideTackWindows(
  windows: readonly TackWindowSnapshot[],
  remembered: ReadonlyMap<PolarWindowMinutes, TackMemory | null>,
  nowMs: number,
): TackWindowDecision[] {
  return windows.map(window => {
    const previous = remembered.get(window.minutes) ?? null;
    const keep = { minutes: window.minutes, notify: false, remembered: previous };
    if (!window.covered || !window.evaluation) return keep;
    const { advice, gainKn } = window.evaluation;
    if (!advice) {
      const rearm = gainKn == null || gainKn < TACK_REARM_KN;
      return rearm ? { minutes: window.minutes, notify: false, remembered: null } : keep;
    }
    const key = tackAdviceKey(advice);
    if (previous && previous.key === key && nowMs - previous.at < TACK_REPEAT_MS) return keep;
    return { minutes: window.minutes, notify: true, remembered: { key, at: nowMs } };
  });
}

export interface CoordinatedAlerts {
  /** Memory to keep for each sail window. */
  sailMemory: SailWindowDecision[];
  tackMemory: TackWindowDecision[];
  /** Windows whose sail advice goes out now. */
  sendSail: PolarWindowMinutes[];
  sendTack: PolarWindowMinutes[];
  lastAlertAt: number | null;
}

/**
 * Sail and tack advice share one clock. Everything due at once goes out as one
 * notification, and no notification follows another within `gapMs`. Advice that
 * comes due inside the gap is not remembered, so it is still due when the gap
 * ends, unless it has stopped applying by then.
 */
export function coordinateSailAlerts(
  sail: readonly SailWindowDecision[],
  sailPrevious: ReadonlyMap<PolarWindowMinutes, string | null>,
  tack: readonly TackWindowDecision[],
  tackPrevious: ReadonlyMap<PolarWindowMinutes, TackMemory | null>,
  lastAlertAt: number | null,
  nowMs: number,
  gapMs = SAIL_ALERT_MIN_GAP_MS,
): CoordinatedAlerts {
  const due = sail.some(item => item.notify) || tack.some(item => item.notify);
  const open = lastAlertAt == null || nowMs - lastAlertAt >= gapMs;
  if (!due || open) {
    return {
      sailMemory: sail.slice(),
      tackMemory: tack.slice(),
      sendSail: sail.filter(item => item.notify).map(item => item.minutes),
      sendTack: tack.filter(item => item.notify).map(item => item.minutes),
      lastAlertAt: due ? nowMs : lastAlertAt,
    };
  }
  return {
    sailMemory: sail.map(item => item.notify
      ? { ...item, notify: false, remembered: sailPrevious.get(item.minutes) ?? null }
      : item),
    tackMemory: tack.map(item => item.notify
      ? { ...item, notify: false, remembered: tackPrevious.get(item.minutes) ?? null }
      : item),
    sendSail: [],
    sendTack: [],
    lastAlertAt,
  };
}
