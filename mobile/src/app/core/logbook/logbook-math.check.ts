import { emptyReading, Passage, TrackSample } from '../models/logbook.model';
import { entryReasonLabel, logbookToCsv, logbookToGpx } from './logbook-export';
import { logLevelsSummary } from './logbook-levels';
import { enginesRunning, ingestSignalK } from './logbook-ingest';
import {
  anchoringPauseActive,
  bearingDeg,
  beaufortFromKnots,
  derivePropulsion,
  DESTINATION_PROGRESS_HOURS,
  destinationBearingDeg,
  destinationDistanceNm,
  etaIso,
  formatPosition,
  formatProgressNm,
  haversineNm,
  intervalDue,
  latestSlotMs,
  nextSlotMs,
  holdSailAdvice,
  livePropulsion,
  passageIsActive,
  passageMarkOpen,
  pressureHpa,
  progressToDestinationNm,
  propulsionTriggerFor,
  rpmFromRevolutions,
  summarizeTrack,
  temperatureC,
  vmgKnots,
} from './logbook-math';
import { LogEntry } from '../models/logbook.model';

export function logbookMathFailures(): string[] {
  const failures: string[] = [];
  const expect = (condition: boolean, message: string) => {
    if (!condition) failures.push(message);
  };

  const equator = haversineNm({ lat: 0, lon: 0 }, { lat: 0, lon: 1 });
  expect(Math.abs(equator - 60.04) < 0.2, `one degree of longitude at the equator is about 60 nm, got ${equator}`);
  expect(Math.abs(bearingDeg({ lat: 0, lon: 0 }, { lat: 1, lon: 0 }) - 0) < 0.1, 'north bearing');
  expect(Math.abs(bearingDeg({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) - 90) < 0.1, 'east bearing');
  expect(Math.abs(bearingDeg({ lat: 0, lon: 0 }, { lat: -1, lon: 0 }) - 180) < 0.1, 'south bearing');
  expect(Math.abs(bearingDeg({ lat: 0, lon: 0 }, { lat: 0, lon: -1 }) - 270) < 0.1, 'west bearing');
  expect(Math.abs(bearingDeg({ lat: 0, lon: 179 }, { lat: 0, lon: -179 }) - 90) < 0.1, 'dateline bearing stays east');
  expect(Math.abs(bearingDeg(
    { lat: 50 + 3 / 60 + 59 / 3600, lon: -(5 + 42 / 60 + 53 / 3600) },
    { lat: 58 + 38 / 60 + 38 / 3600, lon: -(3 + 4 / 60 + 12 / 3600) },
  ) - 9.1198) < 0.001, 'published initial great-circle bearing');
  expect(formatPosition(24.52, -64.21333) === "24°31.2'N  064°12.8'W", `position format ${formatPosition(24.52, -64.21333)}`);
  expect(beaufortFromKnots(18) === 5, '18 kn is force 5');
  expect(beaufortFromKnots(0.2) === 0, 'calm');
  expect(pressureHpa(101325) === 1013.3, `pascals to hPa, got ${pressureHpa(101325)}`);
  expect(pressureHpa(1013) === 1013, 'hPa passthrough');
  expect(temperatureC(293.15) === 20, 'kelvin to C');
  expect(temperatureC(20) === 20, 'celsius passthrough');
  expect(rpmFromRevolutions(10) === 600, '10 Hz is 600 rpm');
  expect(rpmFromRevolutions(1800) === 1800, 'already rpm');

  expect(derivePropulsion({ navState: 'moored', enginesRunning: true, sailsUp: false, sogKn: 0 }) === 'anchored', 'moored');
  expect(derivePropulsion({ navState: null, enginesRunning: true, sailsUp: true, sogKn: 6 }) === 'motor-sailing', 'motor sailing');
  expect(derivePropulsion({ navState: null, enginesRunning: true, sailsUp: false, sogKn: 6 }) === 'motoring', 'motoring');
  expect(derivePropulsion({ navState: null, enginesRunning: false, sailsUp: true, sogKn: 6 }) === 'sailing', 'sailing');
  expect(derivePropulsion({ navState: null, enginesRunning: false, sailsUp: false, sogKn: 0 }) === 'stopped', 'stopped');

  const anchoredReading = emptyReading();
  anchoredReading.navState = 'anchored';
  anchoredReading.position = { lat: 24.5, lon: -64.2 };
  expect(
    livePropulsion(anchoredReading, { main: 'Full main', headsail: 'Jib' }) === 'anchored',
    'a live anchored navigation state is anchored even with sails set',
  );
  const mooredReading = emptyReading();
  mooredReading.navState = 'moored';
  mooredReading.sogKn = 0;
  expect(livePropulsion(mooredReading, { main: '', headsail: '' }) === 'anchored', 'moored is the same conclusion');
  const sailingReading = emptyReading();
  sailingReading.sogKn = 6;
  sailingReading.twsKn = 12;
  expect(
    livePropulsion(sailingReading, { main: 'Full main', headsail: 'Jib' }) === 'sailing',
    'underway with sails is not anchored',
  );
  const navOnly = emptyReading();
  navOnly.navState = 'anchored';
  expect(livePropulsion(navOnly, { main: '', headsail: '' }) === null, 'navigation state alone is not a live reading');

  expect(holdSailAdvice(emptyReading()), 'an empty reading holds sail advice');
  expect(holdSailAdvice(navOnly), 'moored or anchored holds sail advice before any other reading');
  const dock = emptyReading();
  dock.position = { lat: 24.5, lon: -64.2 };
  dock.sogKn = 0;
  dock.stwKn = 0;
  dock.twsKn = 8;
  expect(holdSailAdvice(dock), 'no way on at the dock holds sail advice');
  const noisy = emptyReading();
  noisy.sogKn = 0.2;
  noisy.stwKn = 0;
  expect(holdSailAdvice(noisy), 'speed under 0.4 kn holds sail advice');
  const alongside = emptyReading();
  alongside.sogKn = 0;
  alongside.engines = [{ id: 'port', rpm: 800, hours: null, state: 'started', running: true }];
  expect(holdSailAdvice(alongside), 'engines alongside with no way on hold sail advice');
  const dragging = emptyReading();
  dragging.navState = 'moored';
  dragging.sogKn = 1.2;
  dragging.position = { lat: 1, lon: 2 };
  expect(holdSailAdvice(dragging), 'moored holds sail advice even with way on');
  const windOnly = emptyReading();
  windOnly.twsKn = 12;
  expect(holdSailAdvice(windOnly), 'wind without way on holds sail advice');
  const sailing = emptyReading();
  sailing.sogKn = 6;
  sailing.twsKn = 12;
  expect(!holdSailAdvice(sailing), 'way on releases sail advice without a navigation state');
  const throughWater = emptyReading();
  throughWater.stwKn = 0.4;
  throughWater.sogKn = 0;
  expect(!holdSailAdvice(throughWater), 'speed through water at 0.4 kn is way on');

  const midnight = Date.UTC(2026, 9, 2, 0, 0, 0);
  expect(latestSlotMs(Date.UTC(2026, 9, 2, 7, 30), 6, 0) === midnight + 6 * 3_600_000, '6 h slot at 06:00');
  expect(latestSlotMs(Date.UTC(2026, 9, 2, 4, 0), 3, 120) === Date.UTC(2026, 9, 2, 2, 0), '3 h offset 02:00');
  expect(intervalDue(Date.UTC(2026, 9, 2, 6, 1), Date.UTC(2026, 9, 2, 0, 5), 6, 0), 'interval due after 06:00');
  expect(!intervalDue(Date.UTC(2026, 9, 2, 6, 1), Date.UTC(2026, 9, 2, 6, 0), 6, 0), 'interval not due twice');
  expect(
    !intervalDue(Date.UTC(2026, 9, 2, 6, 1), Date.UTC(2026, 9, 2, 5, 59), 6, 0),
    'an event entry a minute before the slot stands in for the interval',
  );
  expect(
    nextSlotMs(Date.UTC(2026, 9, 2, 6, 5), Date.UTC(2026, 9, 2, 5, 59), 6, 0) === Date.UTC(2026, 9, 2, 12, 0),
    'the next log moves on once an event stood in for the interval',
  );
  expect(entryReasonLabel({ trigger: 'watch-change', coversInterval: true }) === 'watch + interval', 'merged entry names both reasons');
  expect(entryReasonLabel({ trigger: 'interval' }) === 'interval', 'plain interval label');
  expect(anchoringPauseActive('anchored', 0, ANCHOR, true), 'pause after 15 min anchored');
  expect(!anchoringPauseActive('sailing', 0, ANCHOR, true), 'sailing does not pause');

  const samples: TrackSample[] = [
    { at: 0, lat: 0, lon: 0, twsKn: 10, pressureHpa: 1016, tripLogM: 0, sogKn: 6 },
    { at: 3_600_000, lat: 0.1, lon: 0, twsKn: 20, pressureHpa: 1014, tripLogM: 1852, sogKn: 6 },
  ];
  const summary = summarizeTrack(samples, 0, 3_600_000, 1014);
  expect(summary.meanTwsKn === 15, `mean tws ${summary.meanTwsKn}`);
  expect(summary.gustSinceKn === 20, 'gust');
  expect(summary.groundNm != null && summary.groundNm > 5, `ground distance ${summary.groundNm}`);
  expect(summary.logNm === 1, `log nm ${summary.logNm}`);

  const passage: Passage = {
    id: 'p',
    name: 'Test',
    destinationName: 'Bermuda',
    destinationLat: 32.3,
    destinationLon: -64.8,
    arrivalRadiusNm: 0.3,
    waypoints: [],
    departedAt: '2026-10-02T00:00:00.000Z',
    arrivedAt: null,
    watch: 'Ian',
    updatedAt: '2026-10-02T00:00:00.000Z',
  };
  const dtg = destinationDistanceNm({ lat: 32.3, lon: -64.8 }, passage);
  expect(dtg === 0, `dtg at destination ${dtg}`);
  expect(passageIsActive(passage), 'a departed passage with a destination is active');
  expect(!passageIsActive({ ...passage, departedAt: null }), 'before departure the passage is not active');
  expect(!passageIsActive({ ...passage, arrivedAt: passage.departedAt }), 'an arrived passage is not active');
  const notLeft = { ...passage, departedAt: null, arrivedAt: null };
  expect(passageMarkOpen(notLeft, 'departure'), 'departure is open before leaving');
  expect(!passageMarkOpen(notLeft, 'arrival'), 'arrival waits until the passage has departed');
  expect(!passageMarkOpen(null, 'departure'), 'a missing passage cannot be marked');
  expect(!passageMarkOpen(passage, 'departure'), 'departure does not repeat');
  expect(passageMarkOpen(passage, 'arrival'), 'arrival is open after departure');
  const finished = { ...passage, arrivedAt: passage.departedAt };
  expect(!passageMarkOpen(finished, 'departure'), 'an arrived passage does not depart');
  expect(!passageMarkOpen(finished, 'arrival'), 'arrival does not repeat');
  expect(!passageMarkOpen({ ...passage, departedAt: null, arrivedAt: passage.updatedAt }, 'departure'), 'arrival closes departure too');
  expect(destinationBearingDeg({ lat: 32.3, lon: -64.8 }, passage) == null, 'a bearing on the destination is undefined');
  const northOfMark = destinationBearingDeg({ lat: 32, lon: -64.8 }, passage);
  expect(northOfMark != null && Math.abs(northOfMark - 0) < 1, `heading north to the mark, got ${northOfMark}`);
  const hour = 3_600_000;
  const toward: Passage = { ...passage, destinationLat: 1, destinationLon: 0 };
  const track: TrackSample[] = [
    { at: 0, lat: 0, lon: 0, twsKn: null, pressureHpa: null, tripLogM: null, sogKn: 6 },
  ];
  const closer = progressToDestinationNm(track, { lat: 0.1, lon: 0 }, toward, hour, 1);
  expect(closer != null && closer > 5 && closer < 7, `an hour closer to the finish, got ${closer}`);
  const farther = progressToDestinationNm(track, { lat: -0.1, lon: 0 }, toward, hour, 1);
  expect(farther != null && farther < -5 && farther > -7, `an hour farther from the finish, got ${farther}`);
  expect(progressToDestinationNm(track, { lat: 0.1, lon: 0 }, toward, hour, 4) == null, 'four hours needs a fix from then');
  expect(DESTINATION_PROGRESS_HOURS.join(',') === '1,4,6,12,24', 'progress windows');
  expect(formatProgressNm(6.24) === '+6.2 nm', 'progress closer has a plus');
  expect(formatProgressNm(-1.4) === '-1.4 nm', 'progress farther has a minus');
  expect(formatProgressNm(0) === '0.0 nm', 'no progress is unsigned');
  expect(formatProgressNm(null) === '—', 'no figure is a dash');
  expect(vmgKnots(8, 0, 0) === 8, 'vmg dead on');
  expect(etaIso(6, 6, Date.UTC(2026, 9, 2, 0, 0)) === '2026-10-02T01:00:00.000Z', 'eta');
  expect(
    propulsionTriggerFor('anchored', 'sailing', { ...passage, departedAt: null }, 100) === 'departure',
    'leaving anchor starts the passage',
  );
  expect(
    propulsionTriggerFor('anchored', 'sailing', { ...passage, departedAt: null, arrivedAt: passage.updatedAt }, 100) === 'propulsion-change',
    'an arrived passage does not depart when it gets underway',
  );
  expect(
    propulsionTriggerFor('sailing', 'anchored', passage, 0.1) === 'arrival',
    'anchoring inside the arrival radius',
  );
  expect(
    propulsionTriggerFor('sailing', 'motoring', passage, 40) === 'propulsion-change',
    'engine start is a propulsion change',
  );

  const reading = emptyReading();
  ingestSignalK(reading, 'navigation.position', { latitude: 1, longitude: 2 }, 1_000);
  ingestSignalK(reading, 'self.environment.wind.speedTrue', 10, 1_000);
  ingestSignalK(reading, 'propulsion.port.revolutions', 10, 1_000);
  ingestSignalK(reading, 'electrical.batteries.house.capacity.stateOfCharge', 0.84, 1_000);
  ingestSignalK(reading, 'tanks.fuel.main.currentLevel', 0.5, 1_000);
  expect(reading.position?.lat === 1, 'position ingested');
  expect(reading.twsKn != null && Math.abs(reading.twsKn - 19.4) < 0.1, `tws knots ${reading.twsKn}`);
  expect(enginesRunning(reading), '10 Hz is an engine running');
  expect(reading.batteries[0]?.soc === 0.84, 'battery soc');
  expect(reading.tanks[0]?.level === 0.5, 'fuel level');

  const entry = sampleEntry();
  const csv = logbookToCsv([entry]);
  expect(csv.includes('"squall, east"'), 'csv quotes commas');
  expect(csv.split('\n')[0].includes('time_utc'), 'csv header');
  expect(csv.split('\n')[0].includes('house_battery_pct'), 'csv keeps a house battery column');
  const levels = logLevelsSummary({
    ...entry,
    ship: {
      batteries: [
        { id: '1', soc: 0.1, volts: 12 },
        { id: '0', soc: 0.84, volts: 26.4 },
      ],
      tanks: [
        { id: '0', type: 'freshWater', level: 0.805 },
        { id: 'port', type: 'fuel', level: 0.5 },
        { id: 'starboard', type: 'fuel', level: 0.25 },
        { id: '0', type: 'blackWater', level: 0.9 },
      ],
    },
  });
  expect(
    levels === 'Water 80.5% · Fuel port 50% · Fuel starboard 25% · House 84%',
    `log levels ${levels}`,
  );
  const titled = logLevelsSummary({
    ...entry,
    ship: {
      batteries: [{ id: '0', soc: 0.84, volts: 26.4 }],
      tanks: [
        { id: '0', type: 'freshWater', level: 0.805 },
        { id: '0', type: 'fuel', level: 0.5 },
        { id: '1', type: 'fuel', level: 0.25 },
      ],
    },
  }, (kind, id) => {
    if (kind === 'water' && id === '0') return 'Galley';
    if (kind === 'fuel' && id === '0') return 'Port fuel';
    return null;
  });
  expect(
    titled === 'Galley 80.5% · Port fuel 50% · Fuel 1 25% · House 84%',
    `named tanks ${titled}`,
  );
  const blankName = logLevelsSummary({
    ...entry,
    ship: { batteries: [], tanks: [{ id: '2', type: 'freshWater', level: 1 }] },
  }, () => '  ');
  expect(blankName === 'Water 100% · House —', `blank name keeps the instance label (${blankName})`);
  const namedHouse = logLevelsSummary({
    ...entry,
    ship: { batteries: [{ id: 'house', soc: 0.5, volts: null }], tanks: [] },
  });
  expect(namedHouse === 'House 50%', `house instance ${namedHouse}`);
  const csvLevels = logbookToCsv([{
    ...entry,
    ship: {
      batteries: [{ id: '0', soc: 0.84, volts: null }],
      tanks: [
        { id: '0', type: 'freshWater', level: 0.8 },
        { id: '0', type: 'blackWater', level: 0.9 },
      ],
    },
  }]);
  expect(csvLevels.includes('water_0_pct'), 'csv names the water tank');
  expect(csvLevels.includes('black') === false, 'csv leaves out black water');
  expect(logLevelsSummary(entry) === '', 'an entry with no tank or house reading stays blank');
  const gpx = logbookToGpx([entry], passage);
  expect(gpx.includes('lat="24.520000"'), 'gpx point');
  expect(gpx.includes('&lt;note&gt;') === false, 'gpx escapes text');
  expect(logbookToGpx([{ ...entry, remarks: 'a < b' }], null).includes('a &lt; b'), 'gpx escapes remarks');

  return failures;
}

const ANCHOR = 15 * 60 * 1000;

function sampleEntry(): LogEntry {
  return {
    id: 'e1',
    passageId: 'p',
    at: '2026-10-02T18:00:00.000Z',
    updatedAt: '2026-10-02T18:00:00.000Z',
    zoneOffsetMin: -300,
    trigger: 'interval',
    position: { lat: 24.52, lon: -64.21333, fixAt: '2026-10-02T18:00:00.000Z' },
    headingTrueDeg: 352,
    cogDeg: 355,
    sogKn: 8.4,
    stwKn: 8.1,
    depthM: 40,
    wind: {
      twsKn: 18,
      twdDeg: 85,
      twaDeg: 40,
      awsKn: 22,
      awaDeg: 30,
      meanTwsSinceLastKn: 16,
      gustSinceLastKn: 24,
      gust10mKn: 24,
      beaufort: 5,
    },
    pressureHpa: 1014,
    pressureTrend3hHpa: -2.1,
    airTempC: 26,
    seaTempC: 27,
    current: { setDeg: null, driftKn: null },
    propulsion: { state: 'sailing', engines: [] },
    sails: { main: '1 reef', headsail: 'Solent', label: '1 reef + Solent', recommended: null },
    distances: {
      sinceLastEntryGroundNm: 24.9,
      sinceLastEntryLogNm: 24,
      sinceLastWaypointNm: 24.9,
      toDestinationNm: 412,
      cmgDeg: 354,
      smgKn: 8.3,
      vmgKn: 8.1,
      etaUtc: null,
    },
    ship: { batteries: [], tanks: [] },
    tripLogM: null,
    watch: 'Ian',
    seaState: null,
    cloudOktas: null,
    visibilityNm: null,
    remarks: 'squall, east',
    staleFields: [],
    corrections: [],
  };
}
