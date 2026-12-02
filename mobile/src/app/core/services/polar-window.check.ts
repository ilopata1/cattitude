import {
  POLAR_BUFFER_MS,
  POLAR_DISPLAY_HOLD_MS,
  POLAR_SAMPLE_INTERVAL_MS,
  POLAR_STALE_AFTER_MS,
  alignHistoryTimestamp,
  courseAverages,
  holdWindowDisplay,
  polarWindowCovered,
  polarWindowReady,
} from './polar-window';

const QUARTER_MS = 15 * 60 * 1000;
const HALF_MS = 30 * 60 * 1000;

export function polarWindowFailures(): string[] {
  const failures: string[] = [];
  const expect = (condition: boolean, message: string) => {
    if (!condition) {
      failures.push(message);
    }
  };

  const now = 10_000_000;
  const at = (ageMs: number) => ({ timestamp: now - ageMs });
  const covered = (samples: { timestamp: number }[], windowMs: number) =>
    polarWindowCovered(samples, windowMs, now);

  expect(POLAR_BUFFER_MS === 60 * 60 * 1000, 'the sample buffer keeps an hour');

  expect(!covered([], POLAR_BUFFER_MS), 'an empty buffer is not a full hour');
  expect(!covered([at(1_000)], POLAR_BUFFER_MS), 'one fresh sample is not a full hour');
  expect(!covered([at(60_000), at(0)], POLAR_BUFFER_MS), 'a minute of samples is not a full hour');
  expect(
    !covered([at(POLAR_BUFFER_MS - POLAR_SAMPLE_INTERVAL_MS - 1), at(0)], POLAR_BUFFER_MS),
    'a window one sample short of an hour stays closed',
  );
  expect(
    covered([at(POLAR_BUFFER_MS - POLAR_SAMPLE_INTERVAL_MS), at(0)], POLAR_BUFFER_MS),
    'samples that reach the far edge of the hour open it',
  );
  expect(
    covered([at(POLAR_BUFFER_MS), at(POLAR_SAMPLE_INTERVAL_MS)], POLAR_BUFFER_MS),
    'a sample kept at the buffer cutoff still counts',
  );
  expect(
    !covered([at(POLAR_BUFFER_MS - POLAR_SAMPLE_INTERVAL_MS)], POLAR_BUFFER_MS),
    'a lone sample at the far edge is not a live window',
  );
  expect(
    !covered([at(POLAR_BUFFER_MS), at(POLAR_STALE_AFTER_MS + 1)], POLAR_BUFFER_MS),
    'a full span with a stale newest sample stays closed',
  );
  expect(
    covered([at(POLAR_BUFFER_MS + 5_000), at(POLAR_BUFFER_MS), at(0)], POLAR_BUFFER_MS),
    'samples already older than the buffer are ignored',
  );

  const quarterFull = [at(QUARTER_MS - POLAR_SAMPLE_INTERVAL_MS), at(0)];
  expect(covered(quarterFull, QUARTER_MS), 'fifteen minutes of samples open the 15-minute window');
  expect(!covered(quarterFull, HALF_MS), 'fifteen minutes of samples leave the 30-minute window closed');
  expect(!covered(quarterFull, POLAR_BUFFER_MS), 'fifteen minutes of samples leave the 60-minute window closed');

  const halfFull = [at(HALF_MS - POLAR_SAMPLE_INTERVAL_MS), at(QUARTER_MS - POLAR_SAMPLE_INTERVAL_MS), at(0)];
  expect(covered(halfFull, QUARTER_MS), 'a full thirty minutes keeps the 15-minute window open');
  expect(covered(halfFull, HALF_MS), 'thirty minutes of samples open the 30-minute window');
  expect(!covered(halfFull, POLAR_BUFFER_MS), 'thirty minutes of samples leave the 60-minute window closed');
  expect(
    !covered([at(HALF_MS - POLAR_SAMPLE_INTERVAL_MS), at(0)], QUARTER_MS),
    'a sample older than fifteen minutes is not the far edge of that window',
  );

  expect(
    !covered([at(QUARTER_MS + 5_000), at(0)], QUARTER_MS),
    'a sample older than fifteen minutes does not by itself open that window',
  );
  expect(
    covered(
      [at(POLAR_BUFFER_MS - POLAR_SAMPLE_INTERVAL_MS), at(QUARTER_MS - POLAR_SAMPLE_INTERVAL_MS), at(0)],
      QUARTER_MS,
    ),
    'samples older than fifteen minutes do not keep that window from opening',
  );

  const gapped = [at(HALF_MS - POLAR_SAMPLE_INTERVAL_MS), at(0)];
  expect(covered(gapped, HALF_MS), 'endpoints alone still span thirty minutes');
  expect(!polarWindowReady(gapped, 15, now), 'a hole in the last fifteen minutes keeps that average closed');
  expect(
    !polarWindowReady(gapped, 30, now),
    'a thirty-minute percentage stays hidden while the fifteen-minute window is empty',
  );
  expect(!polarWindowReady(gapped, 60, now), 'an hour stays closed while the shorter windows are empty');
  expect(polarWindowReady(quarterFull, 15, now), 'fifteen continuous minutes open the short window');
  expect(!polarWindowReady(quarterFull, 30, now), 'fifteen continuous minutes leave thirty closed');
  expect(polarWindowReady(halfFull, 15, now), 'thirty continuous minutes keep fifteen open');
  expect(polarWindowReady(halfFull, 30, now), 'thirty continuous minutes open thirty');
  expect(!polarWindowReady(halfFull, 60, now), 'thirty continuous minutes leave the hour closed');

  const serverNow = 5_000_000;
  const clientNow = serverNow - 30_000;
  expect(
    alignHistoryTimestamp(serverNow, serverNow, clientNow) === clientNow,
    'the newest boat sample is placed at the phone clock',
  );
  expect(
    alignHistoryTimestamp(serverNow - QUARTER_MS, serverNow, clientNow) === clientNow - QUARTER_MS,
    'older boat samples keep their age on the phone clock',
  );

  const open = { covered: true, label: 'open' };
  const closed = { covered: false, label: 'closed' };
  const shown = holdWindowDisplay(open, undefined, now);
  expect(shown.display === open && shown.held?.at === now, 'an open window is shown and remembered');
  const held = holdWindowDisplay(closed, shown.held, now + 1_000);
  expect(
    held.display === open && held.held === shown.held,
    'a short gap keeps the last recommendation on screen',
  );
  const dropped = holdWindowDisplay(closed, shown.held, now + POLAR_DISPLAY_HOLD_MS);
  expect(dropped.display === closed && dropped.held == null, 'a long gap clears the held recommendation');

  const wind = courseAverages([
    { twdDeg: 350, side: 'port' },
    { twdDeg: 10, side: 'port' },
    { twdDeg: 0, side: 'starboard', setDeg: 90, driftKn: 1 },
  ]);
  expect(wind.twdDeg != null && Math.abs(wind.twdDeg) < 1e-6, `350° and 10° average to north, got ${wind.twdDeg}`);
  expect(wind.side === 'starboard', 'the tack is the newest sample\'s');
  expect(wind.current === null, 'current reported in one sample of three is left out');

  const gappy = courseAverages([{ twdDeg: 90 }, {}, {}, {}]);
  expect(gappy.twdDeg === null && gappy.side === null, 'a window mostly without wind direction has none');

  const tide = courseAverages([
    { twdDeg: 0, setDeg: 80, driftKn: 1 },
    { twdDeg: 0, setDeg: 100, driftKn: 1 },
  ]);
  expect(tide.current != null && Math.abs(tide.current.setDeg - 90) < 1e-6, 'current direction is a vector mean');
  expect(tide.current != null && tide.current.driftKn < 1 && tide.current.driftKn > 0.98, 'drift is the vector mean speed');

  return failures;
}
