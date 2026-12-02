import { emptyReading, Passage } from '../models/logbook.model';
import { PolarTable } from '../models/polar.model';
import { interpolateTargetSpeed } from './polar-parser';
import {
  bestVmcLegs,
  chooseVmcAngle,
  circularMeanDeg,
  markOffWindDeg,
  nextPassageMark,
  readingTwdDeg,
  sailCourse,
} from './sail-plan-vmc';

/** Rows of the bundled Outremer 55 polar at 10 and 12 kn. */
const TABLE: PolarTable = {
  twaValues: [50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150],
  twsValues: [10, 12],
  grid: [
    [5.6, 6.7], [6.8, 8.3], [7.6, 9.4], [8.1, 10.2], [8.3, 10.5], [8.3, 10.4],
    [7.9, 9.9], [8.3, 10.5], [7.6, 9.5], [7.0, 8.1], [6.49, 6.8],
  ],
};
const RANGE = { min: 50, max: 150 };
const target = (twa: number, tws: number) => interpolateTargetSpeed(twa, tws, TABLE);

function passage(overrides: Partial<Passage> = {}): Passage {
  return {
    id: 'p',
    name: 'Crossing',
    destinationName: 'Antigua',
    destinationLat: 17,
    destinationLon: -61.8,
    arrivalRadiusNm: 1,
    waypoints: [],
    departedAt: '2026-12-01T00:00:00Z',
    arrivedAt: null,
    watch: '',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

export function sailPlanVmcFailures(): string[] {
  const failures: string[] = [];
  const expect = (condition: boolean, message: string) => {
    if (!condition) failures.push(message);
  };
  const near = (a: number | null | undefined, b: number, tol = 0.5) => a != null && Math.abs(a - b) <= tol;

  expect(near(markOffWindDeg(10, 350), 20), 'a mark 20° right of the wind is 20° off it');
  expect(near(markOffWindDeg(190, 10), 180), 'a mark dead downwind is 180° off the wind');
  expect(near(circularMeanDeg([350, 10]), 0) || near(circularMeanDeg([350, 10]), 360), 'wind direction averages across north');

  const beam = chooseVmcAngle({ markName: 'A', bearingDeg: 90, twdDeg: 0 }, 12, target, RANGE);
  expect(beam?.mode === 'direct' && near(beam.sailTwaDeg, 90), 'a mark on the beam is laid directly');

  const beat = chooseVmcAngle({ markName: 'A', bearingDeg: 20, twdDeg: 0 }, 12, target, RANGE);
  expect(beat?.mode === 'upwind' && (beat?.sailTwaDeg ?? 0) >= 50, 'a mark 20° off the wind means tacking at a polar angle');
  expect(beat != null && beat.sailTwaDeg !== 20, 'the chart is not read at the mark angle when the mark is in the no-go zone');

  const run = chooseVmcAngle({ markName: 'A', bearingDeg: 180, twdDeg: 0 }, 12, target, RANGE);
  expect(run?.mode === 'downwind' && (run?.sailTwaDeg ?? 999) <= 150, 'a mark dead downwind means gybing inside the polar');

  // At 12 kn a mark 120° off the wind is laid at 120°, where the polar has a local peak.
  const reach = chooseVmcAngle({ markName: 'A', bearingDeg: 120, twdDeg: 0 }, 12, target, RANGE);
  expect(reach?.mode === 'direct' && near(reach.sailTwaDeg, 120), 'a broad reach on the polar peak is laid directly');

  // A mark 60° off the wind at 10 kn is above the best upwind angle, so it is laid.
  // Scoring one heading alone would say foot off to 80°, which never gets back to the mark.
  const close = chooseVmcAngle({ markName: 'A', bearingDeg: 60, twdDeg: 0 }, 10, target, RANGE);
  expect(close?.mode === 'direct' && near(close.sailTwaDeg, 60), 'a mark that can be laid is laid, not footed off');

  // A dead downwind mark gybes between the two deepest polar angles.
  const deep = bestVmcLegs(180, 12, target, RANGE);
  expect(deep != null && deep.oppositeTacks && near(deep.twaDeg, deep.otherTwaDeg), 'downwind legs mirror each other');

  // Two near-equal ways to a mark straight downwind: keep the previous angle while it is within 3%.
  const peaks = (speed140: number) => (twa: number) => {
    const r = Math.round(twa);
    return r === 110 ? 10 : r === 140 ? speed140 : 3;
  };
  const twoRange = { min: 100, max: 150 };
  // 110° legs make 10·cos70 = 3.42 kn; 140° legs make S·cos40.
  const fresh = bestVmcLegs(180, 12, peaks(5), twoRange);
  expect(near(fresh?.twaDeg, 140), 'with no history the faster route wins');
  const kept = bestVmcLegs(180, 12, peaks(5), twoRange, 110);
  expect(near(kept?.twaDeg, 110) === false, 'a route more than 3% slower is not kept');
  const close140 = 3.42 / Math.cos((40 * Math.PI) / 180) + 0.05;
  const keptClose = bestVmcLegs(180, 12, peaks(close140), twoRange, 110);
  expect(near(keptClose?.twaDeg, 110), 'a near-equal earlier route is kept, so the advice does not flip');

  expect(nextPassageMark(passage({ departedAt: null })) === null, 'no mark before departure');
  expect(nextPassageMark(passage({ arrivedAt: '2026-12-03T00:00:00Z' })) === null, 'no mark after arrival');
  const waypoints = [
    { id: '1', name: 'Gate', lat: 18, lon: -40, passedAt: '2026-12-01T10:00:00Z' },
    { id: '2', name: 'Turn', lat: 17.5, lon: -50, passedAt: null },
  ];
  expect(nextPassageMark(passage({ waypoints }))?.name === 'Turn', 'the first waypoint not yet passed is the mark');
  expect(
    nextPassageMark(passage({ waypoints: waypoints.map(w => ({ ...w, passedAt: 'x' })) }))?.name === 'Antigua',
    'the destination is the mark once every waypoint is passed',
  );
  expect(sailCourse(passage(), { lat: 17, lon: -30 }, null) === null, 'no course without a wind direction');
  expect(sailCourse(passage(), null, 90) === null, 'no course without a position');
  const course = sailCourse(passage(), { lat: 17, lon: -30 }, 90);
  expect(course != null && near(course.bearingDeg, 270, 10), 'the bearing to a destination due west is about 270°');

  const now = 1_000_000;
  const direct = emptyReading();
  direct.twdDeg = 45;
  direct.seen['twd'] = now - 1000;
  expect(near(readingTwdDeg(direct, now), 45), 'the sent wind direction is used');
  const derived = emptyReading();
  derived.headingTrueDeg = 100;
  derived.twaDeg = -30;
  derived.seen['heading'] = now;
  derived.seen['twa'] = now;
  expect(near(readingTwdDeg(derived, now), 70), 'heading plus signed TWA gives the wind direction');
  const stale = emptyReading();
  stale.twdDeg = 45;
  stale.seen['twd'] = now - 120_000;
  expect(readingTwdDeg(stale, now) === null, 'a stale wind direction is not used');

  return failures;
}
