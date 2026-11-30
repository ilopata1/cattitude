import { TackAdvisorInput, evaluateTack, headingForTack, maneuverFor, tackAdviceText } from './tack-advisor';

const flat = () => 6;

function input(overrides: Partial<TackAdvisorInput>): TackAdvisorInput {
  return {
    twdDeg: 0,
    twsKn: 14,
    twaDeg: 50,
    polarPct: 100,
    side: 'starboard',
    current: null,
    bearingDeg: 20,
    distanceNm: 10,
    targetKn: flat,
    sailFits: () => true,
    sailFor: () => 'Full + jib',
    ...overrides,
  };
}

export function tackAdvisorFailures(): string[] {
  const failures: string[] = [];
  const expect = (condition: boolean, message: string) => {
    if (!condition) failures.push(message);
  };

  expect(headingForTack(0, 45, 'starboard') === 315, 'starboard tack in a northerly heads north-west');
  expect(headingForTack(0, 45, 'port') === 45, 'port tack in a northerly heads north-east');
  expect(maneuverFor(45, 45) === 'tack', 'upwind to upwind is a tack');
  expect(maneuverFor(150, 140) === 'gybe', 'downwind to downwind is a gybe');

  // Beating to a mark 20° right of the wind on starboard: port lays it far better.
  const beat = evaluateTack(input({}));
  expect(beat.advice?.toSide === 'port', `advises port tack, got ${beat.advice?.toSide}`);
  expect(beat.advice?.maneuver === 'tack', 'upwind change is a tack');
  expect(beat.advice?.headingDeg === 50, `steers 50°, got ${beat.advice?.headingDeg}`);
  expect(beat.advice?.sailChange === null, 'no sail change when the sails fit');
  expect((beat.advice?.gainKn ?? 0) > 3, `gain about 3.1 kt, got ${beat.advice?.gainKn}`);

  // Already on the favoured tack: nothing to say, and the gain is negative.
  const favoured = evaluateTack(input({ side: 'port' }));
  expect(favoured.advice === null, 'no advice on the favoured tack');
  expect((favoured.gainKn ?? 0) < 0, 'gain is negative on the favoured tack');

  // Mark 2° off the wind: about 0.3 kt, under the half knot.
  const small = evaluateTack(input({ bearingDeg: 2 }));
  expect(small.advice === null, 'a 0.3 kt gain stays quiet');
  expect(small.gainKn != null && small.gainKn > 0.2 && small.gainKn < 0.5, `gain kept for re-arming, got ${small.gainKn}`);

  // Mark 5° off the wind: about 0.8 kt, enough.
  expect(evaluateTack(input({ bearingDeg: 5 })).advice !== null, 'a 0.8 kt gain advises');

  // Light air: 0.6 kt over 3 kt clears both the half knot and 8%.
  const light = evaluateTack(input({ bearingDeg: 5, targetKn: () => 4.5 }));
  expect(light.advice !== null, `light air gain advises, got ${light.gainKn}`);

  // Close to the mark the tack is not worth it.
  expect(evaluateTack(input({ distanceNm: 0.6 })).advice === null, 'quiet inside a mile of the mark');

  // Below polar: both sides are scaled, so the advice holds but the numbers shrink.
  const slow = evaluateTack(input({ polarPct: 80 }));
  expect(slow.advice != null && (slow.advice.vmcNewKn ?? 0) < (beat.advice?.vmcNewKn ?? 0), 'polar % scales both tacks');

  // A current setting toward the mark adds to both sides equally: the gain is unchanged.
  const tide = evaluateTack(input({ current: { setDeg: 20, driftKn: 1.5 } }));
  expect(Math.abs((tide.gainKn ?? 0) - (beat.gainKn ?? 0)) < 0.11, 'a current along the course does not change the gain');

  // Downwind: on port heading 150°, the mark is at 200°. Starboard gybe is better.
  const run = evaluateTack(input({ twaDeg: 150, side: 'port', bearingDeg: 200 }));
  expect(run.advice?.maneuver === 'gybe', `downwind change is a gybe, got ${run.advice?.maneuver}`);
  expect(run.advice?.toSide === 'starboard', 'gybes onto starboard');
  expect(run.advice?.twaDeg === 150, `searches no deeper than the polar, got ${run.advice?.twaDeg}`);

  // Combined: white sails go to 100° TWA, the kite is far faster deeper. The white-sail
  // gybe gains under half a knot; the kite gybe gains enough.
  const kite = (twa: number) => (twa <= 100 ? 3 : 3 + ((twa - 100) / 50) * 9);
  const combined = evaluateTack(input({
    twaDeg: 100,
    side: 'port',
    bearingDeg: 184.5,
    targetKn: kite,
    sailFits: twa => twa <= 100,
    sailFor: twa => (twa <= 100 ? 'Full + jib' : 'Full + spinnaker'),
  }));
  expect(combined.advice?.sailChange === 'Full + spinnaker', `combined gybe and sail change, got ${JSON.stringify(combined.advice)}`);
  expect(combined.advice?.maneuver === 'gybe', 'combined change is a gybe');

  // A sail change alone on this tack would do as well: no combined warning.
  const symmetric = evaluateTack(input({
    twaDeg: 100,
    side: 'port',
    bearingDeg: 180,
    targetKn: kite,
    sailFits: twa => twa <= 100,
    sailFor: () => 'Full + spinnaker',
  }));
  expect(symmetric.advice === null, 'dead downwind is the same on both gybes');

  const text = beat.advice ? tackAdviceText(beat.advice, 'Bequia', '050°M') : '';
  expect(text.startsWith('Tack onto port: VMC to Bequia about'), `text reads naturally, got "${text}"`);
  expect(text.endsWith('Steer about 050°M.'), `text names the heading, got "${text}"`);

  return failures;
}
