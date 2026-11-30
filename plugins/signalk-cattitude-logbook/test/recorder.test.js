const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const createPlugin = require('../index');
const { watchAssignee } = require('../lib/duty');

const HOUR = 3_600_000;
const START = Date.parse('2026-11-12T12:00:00Z');
const ROTA = {
  startAt: '2026-11-12T12:00',
  crew: [{ id: 'sam', name: 'Sam' }, { id: 'jo', name: 'Jo' }],
  tasks: [{ id: 'watch', name: 'Watch', intervalHours: 4, sequence: ['sam', 'jo'] }],
};

/** Runs the recorder from `fromMs` to `toMs` and returns every entry it wrote. */
async function run(t, { fromMs, toMs, wallOffsetMs = 0, lastIntervalAt }) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: fromMs });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cattitude-recorder-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({
    settings: { intervalHours: 1, offsetMinutes: 0, pauseWhenAnchored: true },
    passage: { id: 'p1', watch: watchAssignee(ROTA, fromMs + wallOffsetMs), departedAt: new Date(START).toISOString(), waypoints: [] },
    rota: ROTA,
    wallOffsetMs,
    lastIntervalAt: lastIntervalAt ?? new Date(fromMs - 10 * 60_000).toISOString(),
    lastEntry: { at: new Date(fromMs - 10 * 60_000).toISOString(), sailsLabel: '' },
  }));
  const written = [];
  let feed = null;
  const app = {
    getDataDirPath: () => dir,
    subscriptionmanager: { subscribe: (sub, unsubs, onError, onDelta) => { feed = onDelta; } },
    resourcesApi: { setResource: async (type, id, value) => { written.push(value['x-cattitude']); } },
    setPluginStatus: () => {},
    error: (message) => { throw new Error(message); },
    debug: () => {},
    handleMessage: () => {},
  };
  const plugin = createPlugin(app);
  plugin.start();
  const push = () => feed({ updates: [{ values: [
    { path: 'navigation.position', value: { latitude: 26.5, longitude: -77.1 } },
    { path: 'navigation.speedOverGround', value: 3 },
    { path: 'navigation.headingTrue', value: 1 },
  ] }] });
  for (let now = fromMs; now < toMs; now += 10_000) {
    push();
    t.mock.timers.tick(10_000);
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  }
  plugin.stop();
  return written;
}

test('a watch change on an interval slot writes one entry that counts as both', async (t) => {
  const written = await run(t, { fromMs: START + 4 * HOUR - 5 * 60_000, toMs: START + 4 * HOUR + 10 * 60_000 });
  assert.deepEqual(written.map((entry) => entry.trigger), ['watch-change']);
  assert.equal(written[0].coversInterval, true);
  assert.equal(written[0].watch, 'Jo');
});

test('a watch change just before the slot still stands in for the interval', async (t) => {
  // The rota runs on the phone wall clock, here 90 s ahead of the boat.
  const written = await run(t, {
    fromMs: START + 4 * HOUR - 5 * 60_000,
    toMs: START + 4 * HOUR + 10 * 60_000,
    wallOffsetMs: 90_000,
  });
  assert.deepEqual(written.map((entry) => entry.trigger), ['watch-change']);
  assert.equal(written[0].coversInterval, true);
});

test('an interval just before a watch change waits and is written once with it', async (t) => {
  // The rota runs 90 s behind, so the interval slot comes first.
  const written = await run(t, {
    fromMs: START + 4 * HOUR - 5 * 60_000,
    toMs: START + 4 * HOUR + 10 * 60_000,
    wallOffsetMs: -90_000,
  });
  assert.deepEqual(written.map((entry) => entry.trigger), ['watch-change']);
  assert.equal(written[0].coversInterval, true);
});

test('intervals away from a watch change are still written on their own', async (t) => {
  const written = await run(t, { fromMs: START + 5 * HOUR - 5 * 60_000, toMs: START + 6 * HOUR + 5 * 60_000 });
  assert.deepEqual(written.map((entry) => entry.trigger), ['interval', 'interval']);
  assert.equal(written[0].coversInterval, undefined);
});
