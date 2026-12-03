/**
 * Wording for the sail-plan notification. Windows that give the same advice are
 * stated once ("The 15, 30, and 60 minute averages all agree on reef 1 + jib"),
 * and a window that disagrees gets its own sentence after them.
 */
import { normalizeSailConfiguration } from '../guide/current-sail';
import { PolarWindowMinutes } from '../models/polar.model';
import { TackAdvice } from '../nav/tack-advisor';

export interface SailAdviceLine {
  minutes: PolarWindowMinutes;
  /** The recommended sails, as the plan names them. */
  recommended: string;
  markName: string | null;
}

export interface TackAdviceLine {
  minutes: PolarWindowMinutes;
  advice: TackAdvice;
  markName: string;
  /** The heading already formatted for display, e.g. "215°M". */
  headingText: string;
}

/** "The 60 minute average", "The 15 and 30 minute averages", "The 15, 30, and 60 minute averages". */
export function windowsSubject(minutes: readonly number[]): string {
  const sorted = [...minutes].sort((a, b) => a - b);
  if (sorted.length === 1) return `The ${sorted[0]} minute average`;
  if (sorted.length === 2) return `The ${sorted[0]} and ${sorted[1]} minute averages`;
  return `The ${sorted.slice(0, -1).join(', ')}, and ${sorted[sorted.length - 1]} minute averages`;
}

/** "suggests" for one window, "agree on" for two, "all agree on" for three or more. */
function agreeVerb(count: number, single: string, plural: string): string {
  if (count === 1) return single;
  return count === 2 ? plural : `all ${plural}`;
}

/**
 * Groups items with the same key, keeping the order of each group's shortest
 * window so the most recent view comes first.
 */
function groupBy<T extends { minutes: number }>(items: readonly T[], key: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of [...items].sort((a, b) => a.minutes - b.minutes)) {
    const k = key(item);
    const group = groups.get(k);
    if (group) group.push(item);
    else groups.set(k, [item]);
  }
  return [...groups.values()];
}

/**
 * One sentence per distinct recommendation, then what is up, once.
 * "The 15 and 30 minute averages agree on reef 1 + jib for the best VMC to Bequia.
 *  The 60 minute average suggests full main + jib. You have full main + genoa up."
 */
export function sailAdviceText(lines: readonly SailAdviceLine[], sailsUp: string): string {
  const usable = lines.filter(line => line.recommended.trim());
  if (!usable.length) return '';
  const groups = groupBy(usable, line =>
    `${normalizeSailConfiguration(line.recommended)}|${(line.markName ?? '').trim().toLowerCase()}`);
  const sentences = groups.map(group => {
    const first = group[0];
    const goal = first.markName?.trim() ? ` for the best VMC to ${first.markName.trim()}` : '';
    const verb = agreeVerb(group.length, 'suggests', 'agree on');
    return `${windowsSubject(group.map(item => item.minutes))} ${verb} ${first.recommended.trim()}${goal}.`;
  });
  const up = sailsUp.trim();
  if (up) sentences.push(`You have ${up} up.`);
  return sentences.join(' ');
}

/**
 * One sentence per distinct manoeuvre (same side, same sail change), with the
 * figures of the shortest window in the group, since it is the most recent.
 * "The 15, 30, and 60 minute averages all agree you should gybe onto port.
 *  VMC to Bequia about 6.2 kt against 5.4 kt now. Steer about 215°M."
 */
export function tackAdviceGroupText(lines: readonly TackAdviceLine[]): string {
  if (!lines.length) return '';
  const groups = groupBy(lines, line =>
    `${line.advice.maneuver}|${line.advice.toSide}|${normalizeSailConfiguration(line.advice.sailChange)}`);
  return groups.map(group => {
    const { advice, markName, headingText } = group[0];
    const verb = advice.maneuver === 'tack' ? 'tack' : 'gybe';
    const sail = advice.sailChange ? ` and change to ${advice.sailChange}` : '';
    const lead = agreeVerb(group.length, 'suggests you', 'agree you should');
    const mark = markName.trim() ? ` to ${markName.trim()}` : '';
    return `${windowsSubject(group.map(item => item.minutes))} ${lead} ${verb} onto ${advice.toSide}${sail}. `
      + `VMC${mark} about ${advice.vmcNewKn.toFixed(1)} kt against ${advice.vmcNowKn.toFixed(1)} kt now. `
      + `Steer about ${headingText}.`;
  }).join('\n');
}
