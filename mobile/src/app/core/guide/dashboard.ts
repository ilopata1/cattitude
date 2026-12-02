/**
 * Home dashboard catalog and persona defaults.
 * Layouts store catalog ids. This module has no Angular imports.
 */

import { FUEL_RANGE_WIDGET_ID } from '../fuel/fuel-range';
import {
  BatteryLevel,
  LevelsState,
  TankKind,
  TankLevel,
  batteriesInOrder,
  batteryTitle,
  levelWidgetId,
  tankKindLabel,
  tankTitle,
  tanksInOrder,
} from '../levels/levels';
import { classifySection } from './chapter-presentation';
import { isSailingVessel, moreMenu } from './more-menu';
import { groupTopics, isPowerPart, POWER_TOPIC_ID, topicIcon, topicTitle } from './power-topic';
import { ReaderView } from './reader-view';

export type DashboardGroup = 'do' | 'know' | 'fix' | 'more' | 'widgets';

export interface DashboardItem {
  id: string;
  kind: 'shortcut' | 'widget';
  group: DashboardGroup;
  label: string;
  subtitle: string;
  icon: string;
  /** Path segments under the vessel tabs route. */
  segments: string[];
  query?: Record<string, string>;
  /** Hidden from the Guest layout and the Guest add list. */
  crewOnly: boolean;
  /** Set on Know sections and on the electrical, controls, and batteries shortcuts. */
  parentId?: string;
  /** Columns on the 2-column home grid. Live readings use 1. Boat rules use the full row. */
  span: 1 | 2;
}

export interface DashboardSystemInput {
  id: string;
  title: string;
  icon?: string;
  subtitle?: string;
  sections?: Array<{ t?: string; type?: string; audience?: string }>;
}

export interface DashboardDoItemInput {
  key: string;
  title: string;
  subtitle?: string;
  icon?: string;
  progressType?: string;
  /** Set when the published checklist is crew-only. */
  crewOnly?: boolean;
}

export interface DashboardCatalogInput {
  vesselType: string | null | undefined;
  systems: DashboardSystemInput[];
  doMenu: Array<{ items: DashboardDoItemInput[] }>;
  learnAvailable: boolean;
  rulesAvailable: boolean;
}

const GUEST_DEFAULT = ['learn', 'do:safety-brief', 'do:gh', 'know:overview', 'know:heads', 'more:ask'];
const CREW_SHORTCUTS = [
  'do:inspection',
  'more:duty',
  'know:engines',
  'know:electrical',
  'know:power',
  'more:sail',
  'more:anchorage',
  'fix',
  'more:ask',
];
const CREW_LIVE = ['widget:aws', 'widget:tws', 'widget:sog', 'widget:awa', 'widget:twa', 'widget:heading', 'widget:cog', 'widget:vmg', 'widget:vmc', 'widget:polar', 'widget:waves'];

export function knowChapterRoute(
  systemId: string,
  section?: string | null,
): { segments: string[]; query: Record<string, string> } {
  const query: Record<string, string> = { system: systemId };
  if (section != null && section !== '') {
    query['section'] = section;
  }
  return { segments: ['know', systemId], query };
}

export function buildDashboardCatalog(input: DashboardCatalogInput): DashboardItem[] {
  const items: DashboardItem[] = [];
  items.push(shortcut({
    id: 'do:inspection',
    group: 'do',
    label: 'Daily inspection',
    subtitle: 'Walk around the boat',
    icon: 'walk-outline',
    segments: ['do', 'inspection'],
  }));
  if (input.learnAvailable) {
    items.push(shortcut({
      id: 'learn',
      group: 'do',
      label: 'Learn the boat',
      subtitle: 'A short path through this boat',
      icon: 'book-outline',
      segments: ['do', 'learn'],
    }));
  }
  const seenDo = new Set<string>();
  for (const section of input.doMenu) {
    for (const item of section.items) {
      if (item.progressType === 'learn' || !item.key || item.key === 'inspection' || seenDo.has(item.key)) {
        continue;
      }
      seenDo.add(item.key);
      items.push(shortcut({
        id: `do:${item.key}`,
        group: 'do',
        label: item.title,
        subtitle: item.subtitle || '',
        icon: item.icon || 'checkmark-circle-outline',
        segments: ['do', 'checklist', item.key],
        crewOnly: item.crewOnly,
      }));
    }
  }

  if (input.rulesAvailable) {
    items.push(shortcut({
      id: 'rules',
      group: 'know',
      label: 'Boat rules',
      subtitle: 'Never, always, and good habits',
      icon: 'clipboard-outline',
      segments: ['home', 'rules'],
    }));
  }

  const topics = groupTopics(input.systems);
  for (const topic of topics) {
    const id = `know:${topic.id}`;
    const topicRoute = knowChapterRoute(topic.id);
    items.push(shortcut({
      id,
      group: 'know',
      label: topicTitle(topic),
      subtitle: topic.id === POWER_TOPIC_ID ? 'Electrical, controls, and batteries' : (topic.systems[0]?.subtitle || ''),
      icon: topicIcon(topic) || 'book-outline',
      segments: topicRoute.segments,
      query: topicRoute.query,
    }));
    for (const system of topic.systems) {
      if (isPowerPart(system.id)) {
        const partRoute = knowChapterRoute(system.id);
        items.push(shortcut({
          id: `know:${system.id}`,
          group: 'know',
          label: system.title || system.id,
          subtitle: 'Power',
          icon: system.icon || 'flash-outline',
          segments: partRoute.segments,
          query: partRoute.query,
          parentId: id,
        }));
      }
      (system.sections ?? []).forEach((section, index) => {
        const label = (section.t || '').trim();
        if (!label || classifySection(section).role === 'omit') {
          return;
        }
        const sectionRoute = knowChapterRoute(system.id, String(index));
        items.push(shortcut({
          id: `know:${system.id}:s:${index}`,
          group: 'know',
          label,
          subtitle: system.title || topicTitle(topic),
          icon: system.icon || topicIcon(topic) || 'book-outline',
          segments: sectionRoute.segments,
          query: sectionRoute.query,
          crewOnly: section.audience === 'crew',
          parentId: id,
        }));
      });
    }
  }

  items.push(shortcut({
    id: 'fix',
    group: 'fix',
    label: 'Fix It',
    subtitle: 'When something is not working',
    icon: 'build-outline',
    segments: ['fix'],
  }));

  for (const row of moreMenu(input.vesselType)) {
    items.push(shortcut({
      id: `more:${row.id}`,
      group: 'more',
      label: row.label,
      subtitle: row.subtitle,
      icon: row.icon || 'ellipse-outline',
      segments: ['more', ...row.route],
    }));
  }

  items.push(
    widget('widget:aws', 'AWS', 'Apparent wind speed', 'wind-outline', 1),
    widget('widget:tws', 'TWS', 'True wind speed', 'wind-outline', 1),
    widget('widget:sog', 'SOG', 'Speed over ground', 'boat', 1),
    widget('widget:awa', 'AWA', 'Apparent wind angle', 'compass-outline', 1),
    widget('widget:twa', 'TWA', 'True wind angle', 'compass-outline', 1),
    widget('widget:heading', 'HDG', 'Compass heading', 'compass-outline', 1),
    widget('widget:cog', 'COG', 'Course over ground', 'navigate-outline', 1),
    widget('widget:depth', 'Depth', 'Live depth', 'water-outline', 1),
    widget('widget:speed', 'Speed', 'Live speed', 'speedometer-outline', 1),
    widget('widget:wind', 'Wind', 'Live wind', 'wind-outline', 1),
    widget(FUEL_RANGE_WIDGET_ID, 'Fuel range', 'Hours and distance at this RPM', 'flame-outline', 2, ['more', 'levels']),
    widget('widget:waves', 'Waves', 'Height, period, and direction', 'water-outline', 2, ['waves']),
    widget('widget:dtg', 'To destination', 'Distance left to the passage destination', 'flag-outline', 1, ['more', 'logbook']),
    widget('widget:progress-1h', 'Progress 1 h', 'Miles closer to the destination in the last hour', 'trending-up-outline', 1, ['more', 'logbook']),
    widget('widget:progress-24h', 'Progress 24 h', 'Miles closer to the destination in the last 24 hours', 'trending-up-outline', 1, ['more', 'logbook']),
  );
  if (isSailingVessel(input.vesselType)) {
    items.push(
      widget('widget:vmg', 'VMG', 'Speed made good to the wind', 'speedometer-outline', 1),
      widget('widget:vmc', 'VMC', 'Speed toward the passage destination', 'navigate-outline', 1),
      widget('widget:polar', 'Polar', '15, 30, and 60 minute average', 'trending-up-outline', 2),
    );
  }
  if (input.rulesAvailable) {
    items.push(widget('widget:rules', 'Boat rules', 'Never, always, and good habits', 'clipboard-outline', 2));
  }
  return items;
}

export function defaultTileIds(
  view: ReaderView,
  catalog: DashboardItem[],
  signalK: boolean,
): string[] {
  const ids = new Set(visibleItems(catalog, view).map((item) => item.id));
  if (view === 'guest') {
    return GUEST_DEFAULT.filter((id) => ids.has(id));
  }
  const shortcuts = CREW_SHORTCUTS.filter((id) => {
    if (id === 'know:power' && ids.has('know:electrical')) {
      return false;
    }
    return ids.has(id);
  });
  const live = signalK ? CREW_LIVE.filter((id) => ids.has(id)) : [];
  return [...live, ...shortcuts];
}

/** A home that already shows the polar tile picks up VMG and VMC in front of it. */
function withMadeGoodTiles(ids: string[]): string[] {
  const at = ids.indexOf('widget:polar');
  if (at < 0) return ids;
  const insert = ['widget:vmg', 'widget:vmc'].filter((id) => !ids.includes(id));
  if (!insert.length) return ids;
  const next = ids.slice();
  next.splice(at, 0, ...insert);
  return next;
}

/** A home that already shows AWA picks up TWA beside it. A cleared home stays empty. */
function withTrueWindTile(ids: string[]): string[] {
  if (ids.includes('widget:twa') || !ids.includes('widget:awa')) {
    return ids;
  }
  const next = ids.slice();
  next.splice(next.indexOf('widget:awa') + 1, 0, 'widget:twa');
  return next;
}

/** Saved `undefined` means the persona default. An empty list is a cleared home. */
export function layoutIds(
  saved: string[] | undefined,
  view: ReaderView,
  catalog: DashboardItem[],
  signalK: boolean,
): string[] {
  const chosen = saved ?? defaultTileIds(view, catalog, signalK);
  return resolveDashboard(withMadeGoodTiles(withTrueWindTile(chosen)), catalog, view).map((item) => item.id);
}

export function resolveDashboard(
  ids: string[],
  catalog: DashboardItem[],
  view: ReaderView,
): DashboardItem[] {
  const byId = new Map(visibleItems(catalog, view).map((item) => [item.id, item]));
  const resolved: DashboardItem[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const item = byId.get(id);
    if (!item || seen.has(id)) {
      continue;
    }
    seen.add(id);
    resolved.push(item);
  }
  return resolved;
}

export function visibleItems(catalog: DashboardItem[], view: ReaderView): DashboardItem[] {
  return view === 'crew' ? catalog : catalog.filter((item) => !item.crewOnly);
}

/** One home tile per tank or battery seen on the stream. None belong in a default layout. */
export function levelDashboardItems(state: LevelsState): DashboardItem[] {
  return [
    ...tanksInOrder(state).map((tank) => levelTile(tank)),
    ...batteriesInOrder(state).map((battery) => batteryTile(battery)),
  ];
}

function levelTile(tank: TankLevel): DashboardItem {
  return widget(
    levelWidgetId(tank.kind, tank.id),
    tankTitle(tank),
    tankKindLabel(tank.kind),
    tankIcon(tank.kind),
    1,
    ['more', 'levels'],
  );
}

function batteryTile(battery: BatteryLevel): DashboardItem {
  return widget(
    levelWidgetId('battery', battery.id),
    batteryTitle(battery),
    'Voltage, current, and charge',
    'battery-half-outline',
    1,
    ['more', 'levels'],
  );
}

function tankIcon(kind: TankKind): string {
  switch (kind) {
    case 'fuel':
      return 'flame-outline';
    case 'freshWater':
      return 'water-outline';
    case 'blackWater':
      return 'flask-outline';
  }
}

function shortcut(item: Omit<DashboardItem, 'kind' | 'span' | 'crewOnly'> & { crewOnly?: boolean }): DashboardItem {
  return {
    ...item,
    kind: 'shortcut',
    span: 1,
    crewOnly: item.crewOnly === true,
  };
}

function widget(
  id: string,
  label: string,
  subtitle: string,
  icon: string,
  span: 1 | 2,
  segments?: string[],
): DashboardItem {
  return {
    id,
    kind: 'widget',
    group: 'widgets',
    label,
    subtitle,
    icon,
    segments: segments ?? (id === 'widget:rules' ? ['home', 'rules'] : ['more', 'sail']),
    crewOnly: false,
    span,
  };
}
