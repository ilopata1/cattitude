import { TackAdvice } from '../nav/tack-advisor';
import { sailAdviceText, tackAdviceGroupText, windowsSubject } from './sail-watch-text';

function tack(toSide: TackAdvice['toSide'], vmcNewKn: number, sailChange: string | null = null): TackAdvice {
  return {
    maneuver: 'gybe',
    toSide,
    headingDeg: 215,
    twaDeg: 150,
    vmcNowKn: 5.4,
    vmcNewKn,
    gainKn: vmcNewKn - 5.4,
    sailChange,
  };
}

export function sailWatchTextFailures(): string[] {
  const failures: string[] = [];
  const same = (actual: string, expected: string, message: string) => {
    if (actual !== expected) failures.push(`${message}\n  expected: ${expected}\n  actual:   ${actual}`);
  };

  same(windowsSubject([60]), 'The 60 minute average', 'one window');
  same(windowsSubject([30, 15]), 'The 15 and 30 minute averages', 'two windows, shortest first');
  same(windowsSubject([15, 30, 60]), 'The 15, 30, and 60 minute averages', 'three windows');

  same(
    sailAdviceText([
      { minutes: 15, recommended: 'Reef 1 + Jib', markName: 'Bequia' },
      { minutes: 30, recommended: 'reef 1 +  jib', markName: 'Bequia' },
      { minutes: 60, recommended: 'Reef 1 + Jib', markName: 'Bequia' },
    ], 'Full main + Genoa'),
    'The 15, 30, and 60 minute averages all agree on Reef 1 + Jib for the best VMC to Bequia. You have Full main + Genoa up.',
    'three agreeing sail windows are stated once',
  );

  same(
    sailAdviceText([
      { minutes: 60, recommended: 'Full main + Jib', markName: null },
      { minutes: 15, recommended: 'Reef 1 + Jib', markName: null },
      { minutes: 30, recommended: 'Reef 1 + Jib', markName: null },
    ], 'Full main + Genoa'),
    'The 15 and 30 minute averages agree on Reef 1 + Jib. The 60 minute average suggests Full main + Jib. '
      + 'You have Full main + Genoa up.',
    'the agreeing pair is grouped and the dissenter is stated separately',
  );

  same(
    sailAdviceText([{ minutes: 30, recommended: 'Reef 2 + Jib', markName: null }], 'Reef 1 + Jib'),
    'The 30 minute average suggests Reef 2 + Jib. You have Reef 1 + Jib up.',
    'a single window reads as before',
  );

  same(sailAdviceText([], 'Reef 1 + Jib'), '', 'nothing to say without sail advice');

  same(
    tackAdviceGroupText([
      { minutes: 30, advice: tack('port', 6.0), markName: 'Bequia', headingText: '220°M' },
      { minutes: 15, advice: tack('port', 6.2), markName: 'Bequia', headingText: '215°M' },
      { minutes: 60, advice: tack('port', 5.9), markName: 'Bequia', headingText: '222°M' },
    ]),
    'The 15, 30, and 60 minute averages all agree you should gybe onto port. '
      + 'VMC to Bequia about 6.2 kt against 5.4 kt now. Steer about 215°M.',
    'agreeing gybe windows are stated once with the shortest window\'s figures',
  );

  same(
    tackAdviceGroupText([
      { minutes: 15, advice: tack('port', 6.2), markName: 'Bequia', headingText: '215°M' },
      { minutes: 30, advice: tack('port', 6.0), markName: 'Bequia', headingText: '220°M' },
      { minutes: 60, advice: tack('port', 6.4, 'Reef 1 + Code 0'), markName: 'Bequia', headingText: '225°M' },
    ]),
    'The 15 and 30 minute averages agree you should gybe onto port. '
      + 'VMC to Bequia about 6.2 kt against 5.4 kt now. Steer about 215°M.\n'
      + 'The 60 minute average suggests you gybe onto port and change to Reef 1 + Code 0. '
      + 'VMC to Bequia about 6.4 kt against 5.4 kt now. Steer about 225°M.',
    'a window that also wants a sail change is stated separately',
  );

  return failures;
}
