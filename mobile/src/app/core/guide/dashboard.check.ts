import { emptyLevels, ingestLevel } from '../levels/levels';
import {
  buildDashboardCatalog,
  DashboardCatalogInput,
  defaultTileIds,
  layoutIds,
  levelDashboardItems,
  visibleItems,
} from './dashboard';

export function dashboardFailures(): string[] {
  const failures: string[] = [];
  const expect = (condition: boolean, message: string) => {
    if (!condition) {
      failures.push(message);
    }
  };

  const sailing = buildDashboardCatalog(sample('sailing_catamaran'));
  const byId = new Map(sailing.map((item) => [item.id, item]));

  expect(!byId.has('do:learn'), 'learn checklist is not also a Do shortcut');
  expect(byId.get('do:safety-brief')?.segments.join('/') === 'do/checklist/safety-brief', 'safety briefing route');
  expect(byId.get('do:inspection')?.segments.join('/') === 'do/inspection', 'daily inspection opens the walk-around');
  expect(byId.get('do:inspection')?.label === 'Daily inspection', 'daily inspection label');
  expect(byId.get('more:duty')?.label === 'Duty rota', 'duty rota is a home tile');
  expect(byId.get('more:duty')?.segments.join('/') === 'more/duty', 'duty rota route');
  expect(byId.get('know:power')?.query?.['system'] === 'power', 'power topic opens the Power chapter');
  expect(byId.get('know:electrical')?.parentId === 'know:power', 'electrical sits under Power');
  expect(byId.get('know:engines:s:0')?.label === 'Starting', 'engine section keeps its index');
  expect(!byId.has('know:engines:s:1'), 'related sections are omitted');
  expect(byId.get('know:engines:s:2')?.crewOnly === true, 'crew section is marked');
  expect(byId.get('know:heads:s:0')?.query?.['section'] === '0', 'heads section deep link');
  expect(byId.has('more:polar'), 'sailing catalog includes polar');
  expect(byId.get('more:sail')?.label === 'Sail', 'sailing sail label');
  expect(byId.has('widget:rules') && byId.has('rules'), 'rules are a page shortcut and a widget');

  expect(byId.has('know:overview'), 'overview chapter is a home tile');
  expect(byId.get('do:pd')?.crewOnly === true, 'crew checklist is marked');
  expect(byId.get('do:gh')?.crewOnly === false, 'giving a hand stays on the guest home');
  expect(byId.get('fix')?.crewOnly === false, 'Fix It stays on both views');
  expect(visibleItems(sailing, 'guest').some((item) => item.id === 'fix'), 'guest home can open Fix It');
  expect(
    defaultTileIds('guest', sailing, true).join(',') ===
      'learn,do:safety-brief,do:gh,know:overview,know:heads,more:ask',
    'guest default',
  );
  expect(
    !defaultTileIds('guest', sailing, true).includes('do:pd'),
    'guest default hides a crew checklist',
  );
  expect(
    !visibleItems(sailing, 'guest').some((item) => item.id === 'do:pd'),
    'guest add list hides a crew checklist',
  );
  expect(
    visibleItems(sailing, 'crew').some((item) => item.id === 'do:pd'),
    'crew can still open a crew checklist',
  );
  expect(
    !defaultTileIds('guest', sailing, true).includes('do:inspection') &&
      !defaultTileIds('guest', sailing, true).includes('more:duty'),
    'guest default leaves the daily inspection and duty rota off the home',
  );
  const reservedInspection = buildDashboardCatalog({
    ...sample('sailing_catamaran'),
    doMenu: [
      {
        items: [
          { key: 'inspection', title: 'Published inspection', subtitle: 'Checklist', progressType: 'checklist' },
        ],
      },
    ],
  });
  expect(
    reservedInspection.filter((item) => item.id === 'do:inspection').length === 1 &&
      reservedInspection.find((item) => item.id === 'do:inspection')?.segments.join('/') === 'do/inspection',
    'the walk-around keeps the daily inspection tile',
  );
  expect(
    defaultTileIds('crew', sailing, true).join(',') ===
      'widget:aws,widget:tws,widget:sog,widget:awa,widget:twa,widget:heading,widget:cog,widget:vmg,widget:vmc,widget:polar,widget:waves,do:inspection,more:duty,know:engines,know:electrical,more:sail,more:anchorage,fix,more:ask',
    'crew default leads with live readings, then the daily inspection and duty rota',
  );
  expect(byId.get('widget:aws')?.span === 1 && byId.get('widget:polar')?.span === 2, 'wind readings share a cell and polar uses the row');
  expect(byId.get('widget:waves')?.span === 2 && byId.get('widget:waves')?.segments.join('/') === 'waves', 'waves tile opens the waves tab');
  expect(byId.get('widget:fuel-range')?.span === 2, 'fuel range uses a wide tile');
  expect(byId.get('widget:fuel-range')?.segments.join('/') === 'more/levels', 'fuel range opens Levels');
  expect(
    !defaultTileIds('crew', sailing, true).includes('widget:fuel-range'),
    'fuel range stays off the crew default until it is added',
  );
  expect(
    visibleItems(sailing, 'guest').some((item) => item.id === 'widget:fuel-range'),
    'a guest can add the fuel range tile',
  );
  expect(
    defaultTileIds('crew', sailing, false).join(',') ===
      'do:inspection,more:duty,know:engines,know:electrical,more:sail,more:anchorage,fix,more:ask',
    'crew default without Signal K omits live widgets',
  );
  expect(
    layoutIds(['know:engines:s:2', 'learn', 'learn', 'missing'], 'guest', sailing, false).join(',') === 'learn',
    'guest layout drops crew-only and unknown tiles',
  );
  expect(layoutIds([], 'guest', sailing, false).length === 0, 'a cleared home stays empty');
  expect(
    layoutIds(['widget:awa', 'widget:heading'], 'crew', sailing, true).join(',') === 'widget:awa,widget:twa,widget:heading',
    'a saved home with apparent wind gains true wind angle beside it',
  );
  expect(
    layoutIds(['widget:aws'], 'crew', sailing, true).join(',') === 'widget:aws',
    'a saved home without apparent wind does not gain a true wind tile',
  );
  expect(
    layoutIds(['widget:cog', 'widget:polar', 'widget:waves'], 'crew', sailing, true).join(',') ===
      'widget:cog,widget:vmg,widget:vmc,widget:polar,widget:waves',
    'a saved home gains VMG and VMC before polar',
  );
  expect(
    layoutIds(['widget:cog', 'widget:waves'], 'crew', sailing, true).join(',') === 'widget:cog,widget:waves',
    'a saved home without polar stays without VMG',
  );
  expect(
    layoutIds(undefined, 'guest', sailing, false).join(',') ===
      'learn,do:safety-brief,do:gh,know:overview,know:heads,more:ask',
    'an unsaved home uses the guest default',
  );

  const power = buildDashboardCatalog(sample('power_catamaran'));
  const powerIds = power.map((item) => item.id);
  expect(!powerIds.includes('more:polar'), 'power boats hide polar');
  expect(!powerIds.includes('widget:polar'), 'power boats hide the polar widget');
  expect(!powerIds.includes('widget:vmg') && !powerIds.includes('widget:vmc'), 'power boats hide VMG and VMC');
  expect(power.find((item) => item.id === 'more:sail')?.label === 'Instruments', 'power sail row is Instruments');
  for (const id of ['widget:dtg', 'widget:progress-1h', 'widget:progress-24h']) {
    expect(powerIds.includes(id) && byId.has(id), `${id} is offered on every boat`);
    expect(byId.get(id)?.segments.join('/') === 'more/logbook', `${id} opens the logbook`);
  }
  expect(
    !(defaultTileIds('crew', sailing, true) as string[]).includes('widget:dtg'),
    'passage tiles are opt-in, not on the default home',
  );

  const withoutElectrical = buildDashboardCatalog({
    ...sample('sailing_catamaran'),
    systems: sample('sailing_catamaran').systems.filter((system) => system.id !== 'electrical'),
  });
  expect(
    defaultTileIds('crew', withoutElectrical, false).includes('know:power'),
    'crew default uses Power when Electrical is absent',
  );
  expect(
    !defaultTileIds('crew', withoutElectrical, false).includes('know:electrical'),
    'missing electrical is not in the crew default',
  );

  const withoutOverview = buildDashboardCatalog({
    ...sample('sailing_catamaran'),
    systems: sample('sailing_catamaran').systems.filter((system) => system.id !== 'overview'),
  });
  expect(
    !withoutOverview.some((item) => item.id === 'know:overview'),
    'a boat without an overview chapter has no overview tile',
  );
  expect(
    defaultTileIds('guest', withoutOverview, false).join(',') ===
      'learn,do:safety-brief,do:gh,know:heads,more:ask',
    'guest default drops a missing overview tile',
  );

  const levels = emptyLevels();
  ingestLevel(levels, 'tanks.fuel.0.currentLevel', 0.5);
  ingestLevel(levels, 'electrical.batteries.0.voltage', 27);
  const levelItems = levelDashboardItems(levels);
  const withLevels = [...sailing, ...levelItems];
  expect(
    levelItems.map((item) => item.id).join(',') === 'widget:level:fuel:0,widget:level:battery:0',
    'a seen tank and battery become home tiles',
  );
  expect(levelItems.every((item) => item.segments.join('/') === 'more/levels' && item.span === 1), 'level tiles open Levels');
  expect(
    defaultTileIds('crew', withLevels, true).join(',') ===
      'widget:aws,widget:tws,widget:sog,widget:awa,widget:twa,widget:heading,widget:cog,widget:vmg,widget:vmc,widget:polar,widget:waves,do:inspection,more:duty,know:engines,know:electrical,more:sail,more:anchorage,fix,more:ask',
    'level tiles stay off the crew default',
  );
  expect(
    defaultTileIds('guest', withLevels, true).join(',') ===
      'learn,do:safety-brief,do:gh,know:overview,know:heads,more:ask',
    'level tiles stay off the guest default',
  );
  expect(
    visibleItems(withLevels, 'guest').some((item) => item.id === 'widget:level:fuel:0'),
    'a guest can add a tank tile',
  );

  return failures;
}

function sample(vesselType: string): DashboardCatalogInput {
  return {
    vesselType,
    learnAvailable: true,
    rulesAvailable: true,
    doMenu: [
      {
        items: [
          { key: 'learn', title: 'Learn', icon: '📘', progressType: 'learn' },
          { key: 'safety-brief', title: 'Safety briefing', icon: '🛟', subtitle: 'Before departure', progressType: 'checklist' },
          { key: 'gh', title: 'Giving a hand', icon: '🤝', subtitle: 'What a guest can do to help', progressType: 'checklist' },
          { key: 'pd', title: 'Pre-departure', icon: '🚀', subtitle: 'Before leaving', progressType: 'checklist', crewOnly: true },
        ],
      },
    ],
    systems: [
      {
        id: 'overview',
        title: 'Overview',
        icon: '🗺️',
        subtitle: 'Find your way around',
        sections: [{ t: 'Welcome', type: 'prose' }],
      },
      {
        id: 'engines',
        title: 'Engines',
        icon: '⚙️',
        subtitle: 'Both engines',
        sections: [
          { t: 'Starting', type: 'steps' },
          { t: 'Related', type: 'prose' },
          { t: 'Hull connections', type: 'list', audience: 'crew' },
        ],
      },
      { id: 'electrical', title: 'Electrical', icon: '⚡', sections: [{ t: 'Shore power', type: 'steps' }] },
      { id: 'controls', title: 'Controls', icon: '🎛️', sections: [] },
      { id: 'batteries', title: 'Batteries', icon: '🔋', sections: [] },
      { id: 'heads', title: 'Heads', icon: '🚽', subtitle: 'Toilets', sections: [{ t: 'Flushing', type: 'steps' }] },
    ],
  };
}
