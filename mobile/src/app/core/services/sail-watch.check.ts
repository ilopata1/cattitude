import { PolarWindowMinutes } from '../models/polar.model';
import { TackAdvice, TackEvaluation } from '../nav/tack-advisor';
import {
  coordinateSailAlerts,
  decideSailWindows,
  decideTackWindows,
  SailWindowSnapshot,
  TackMemory,
} from './sail-watch';

const MIN = 60_000;

function tackAdvice(toSide: TackAdvice['toSide'], sailChange: string | null = null): TackAdvice {
  return {
    maneuver: 'tack',
    toSide,
    headingDeg: 50,
    twaDeg: 50,
    vmcNowKn: 4,
    vmcNewKn: 5,
    gainKn: 1,
    sailChange,
  };
}

function evaluation(advice: TackAdvice | null, gainKn: number | null): TackEvaluation {
  return { advice, gainKn };
}

function snap(
  minutes: PolarWindowMinutes,
  covered: boolean,
  sailsDiffer: boolean,
  recommendedKey = 'reef 1 + jib',
): SailWindowSnapshot {
  return { minutes, covered, sailsDiffer, recommendedKey };
}

export function sailWatchFailures(): string[] {
  const failures: string[] = [];
  const expect = (condition: boolean, message: string) => {
    if (!condition) {
      failures.push(message);
    }
  };

  const memory = new Map<PolarWindowMinutes, string | null>([
    [15, 'reef 1 + jib'],
    [30, 'full main + jib'],
  ]);
  const held = decideSailWindows(
    [
      snap(15, false, true),
      snap(30, true, false, 'full main + jib'),
      snap(60, true, true, 'reef 2 + jib'),
    ],
    memory,
  );

  expect(!held[0].notify && held[0].remembered === 'reef 1 + jib', 'an uncovered window keeps its memory and stays quiet');
  expect(!held[1].notify && held[1].remembered === null, 'a matching window clears its memory without notifying');
  expect(held[2].notify && held[2].remembered === 'reef 2 + jib', 'a newly covered mismatch notifies on its own');

  const samePlan = decideSailWindows(
    [
      snap(15, true, true, 'reef 1 + jib'),
      snap(30, true, true, 'reef 1 + jib'),
      snap(60, false, true, 'reef 1 + jib'),
    ],
    new Map(),
  );
  expect(samePlan[0].notify && samePlan[1].notify, 'the same recommendation notifies again for each covered window');
  expect(!samePlan[2].notify && samePlan[2].remembered === null, 'the hour stays quiet until it is covered');

  const repeat = decideSailWindows(
    [snap(15, true, true, 'reef 1 + jib')],
    new Map([[15, 'reef 1 + jib']]),
  );
  expect(!repeat[0].notify, 'a window does not repeat the recommendation it already sent');

  const changed = decideSailWindows(
    [snap(30, true, true, 'reef 2 + jib')],
    new Map([[30, 'reef 1 + jib']]),
  );
  expect(changed[0].notify && changed[0].remembered === 'reef 2 + jib', 'a changed recommendation notifies again');

  const matchDoesNotSilence = decideSailWindows(
    [
      snap(15, true, false, 'full main + jib'),
      snap(30, true, true, 'reef 1 + jib'),
    ],
    new Map([[15, 'reef 1 + jib'], [30, null]]),
  );
  expect(!matchDoesNotSilence[0].notify && matchDoesNotSilence[1].notify, 'a 15-minute match still lets the 30-minute mismatch notify');

  const t0 = 100 * MIN;
  const first = decideTackWindows(
    [{ minutes: 15, covered: true, evaluation: evaluation(tackAdvice('port'), 1) }],
    new Map(),
    t0,
  );
  expect(first[0].notify && first[0].remembered?.key === 'port|', 'new tack advice notifies');

  const tackMemory = new Map<PolarWindowMinutes, TackMemory | null>([[15, { key: 'port|', at: t0 }]]);
  const standing = decideTackWindows(
    [{ minutes: 15, covered: true, evaluation: evaluation(tackAdvice('port'), 1) }],
    tackMemory,
    t0 + 10 * MIN,
  );
  expect(!standing[0].notify, 'standing advice is not repeated inside half an hour');
  const repeated = decideTackWindows(
    [{ minutes: 15, covered: true, evaluation: evaluation(tackAdvice('port'), 1) }],
    tackMemory,
    t0 + 31 * MIN,
  );
  expect(repeated[0].notify, 'standing advice is repeated after half an hour');
  const combined = decideTackWindows(
    [{ minutes: 15, covered: true, evaluation: evaluation(tackAdvice('port', 'Full + A2'), 1) }],
    tackMemory,
    t0 + 5 * MIN,
  );
  expect(combined[0].notify, 'adding a sail change is new advice');
  const hysteresis = decideTackWindows(
    [{ minutes: 15, covered: true, evaluation: evaluation(null, 0.4) }],
    tackMemory,
    t0 + 5 * MIN,
  );
  expect(hysteresis[0].remembered?.key === 'port|', 'a gain that dips just under the half knot keeps the memory');
  const rearmed = decideTackWindows(
    [{ minutes: 15, covered: true, evaluation: evaluation(null, 0.2) }],
    tackMemory,
    t0 + 5 * MIN,
  );
  expect(rearmed[0].remembered === null, 'a gain under 0.3 kt re-arms');
  const tackedBack = decideTackWindows(
    [{ minutes: 15, covered: true, evaluation: evaluation(tackAdvice('starboard'), 1) }],
    tackMemory,
    t0 + 5 * MIN,
  );
  expect(tackedBack[0].notify, 'after a tack, advice to tack back is new');

  // One clock for sail and tack advice.
  const sailDue = decideSailWindows([snap(15, true, true, 'reef 1 + jib')], new Map());
  const noTack = decideTackWindows([{ minutes: 15, covered: true, evaluation: evaluation(null, 0) }], new Map(), t0);
  const both = coordinateSailAlerts(sailDue, new Map(), first, new Map(), null, t0);
  expect(both.sendSail.length === 1 && both.sendTack.length === 1 && both.lastAlertAt === t0,
    'sail and tack advice due together go out together');

  const sailOnly = coordinateSailAlerts(sailDue, new Map(), noTack, new Map(), null, t0);
  expect(sailOnly.sendSail.length === 1 && sailOnly.sendTack.length === 0, 'sail advice alone goes out');

  const tooSoon = coordinateSailAlerts(
    decideSailWindows([snap(15, true, false)], new Map()),
    new Map(),
    first,
    new Map(),
    t0 - 5 * MIN,
    t0,
  );
  expect(tooSoon.sendTack.length === 0, 'tack advice waits while the last alert is under 15 minutes old');
  expect(tooSoon.tackMemory[0].remembered === null, 'held advice is not remembered, so it is still due later');
  expect(tooSoon.lastAlertAt === t0 - 5 * MIN, 'holding advice does not restart the clock');

  const later = coordinateSailAlerts(
    decideSailWindows([snap(15, true, false)], new Map()),
    new Map(),
    decideTackWindows([{ minutes: 15, covered: true, evaluation: evaluation(tackAdvice('port'), 1) }], new Map(), t0 + 10 * MIN),
    new Map(),
    t0 - 5 * MIN,
    t0 + 10 * MIN,
  );
  expect(later.sendTack.length === 1, 'held advice goes out once 15 minutes have passed');

  const heldSail = coordinateSailAlerts(
    decideSailWindows([snap(30, true, true, 'reef 2 + jib')], new Map([[30, 'reef 1 + jib']])),
    new Map([[30, 'reef 1 + jib']]),
    [],
    new Map(),
    t0,
    t0 + 3 * MIN,
  );
  expect(heldSail.sendSail.length === 0 && heldSail.sailMemory[0].remembered === 'reef 1 + jib',
    'a second sail window waits too, and keeps its old memory');

  return failures;
}
