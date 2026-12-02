import { Component, DestroyRef, HostListener, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { merge } from 'rxjs';
import { Router } from '@angular/router';
import {
  DashboardGroup,
  DashboardItem,
  buildDashboardCatalog,
  layoutIds,
  levelDashboardItems,
  resolveDashboard,
  visibleItems,
} from '../../core/guide/dashboard';
import { emptyFuelCurve, fuelRangeView, FuelRangeView } from '../../core/fuel/fuel-range';
import { emptyFuelMotion } from '../../core/fuel/fuel-motion';
import { levelWidgetValue, parseLevelWidgetId } from '../../core/levels/levels';
import { resolveLearnPath } from '../../core/guide/learn-path';
import {
  destinationDistanceNm,
  formatProgressNm,
  passageDestination,
  passageIsActive,
  PROGRESS_TRACK_MS,
  progressToDestinationNm,
} from '../../core/logbook/logbook-math';
import { EMPTY_SAIL_ESSENTIALS, EMPTY_WIND_STEER } from '../../core/models/instrument-map.model';
import { emptyReading } from '../../core/models/logbook.model';
import { liveVmcKn, liveVmgKn } from '../../core/nav/made-good';
import {
  POLAR_WINDOW_MINUTES,
  PolarWindowAverages,
  PolarWindowMinutes,
  PolarWindowSet,
} from '../../core/models/polar.model';
import { AlarmNotice, AlarmBannerService } from '../../core/services/alarm-banner.service';
import { ContentService } from '../../core/services/content.service';
import { DashboardLayoutService } from '../../core/services/dashboard-layout.service';
import { FuelCurveSettingsService } from '../../core/services/fuel-curve-settings.service';
import { FuelMotionService } from '../../core/services/fuel-motion.service';
import { HistoryRole } from '../../core/services/instrument-history';
import { InstrumentHistoryService } from '../../core/services/instrument-history.service';
import { InstrumentLiveService } from '../../core/services/instrument-live.service';
import { LogbookSamplerService } from '../../core/services/logbook-sampler.service';
import { LogbookService } from '../../core/services/logbook.service';
import { LevelsService } from '../../core/services/levels.service';
import { PolarService } from '../../core/services/polar.service';
import { WaveEstimatorService } from '../../core/services/wave-estimator.service';
import { formatFrom, formatMetres, formatSeconds, seaStateLabel } from '../../core/waves/wave-estimator';
import { ProgressService } from '../../core/services/progress.service';
import { ReaderViewService } from '../../core/services/reader-view.service';
import { SignalKConnectionState, SignalKService } from '../../core/services/signal-k.service';
import { SignalKSettingsService } from '../../core/services/signal-k-settings.service';
import { VesselContextService } from '../../core/services/vessel-context.service';
import { VesselRouteService } from '../../core/services/vessel-route.service';
import { normalizeAngleDeg } from '../../instruments/skip/wind-steer.util';
import { displayBearing, formatBearing } from '../../core/nav/magnetic';

const HERO_SEEN = 'cattitude.home.heroSeen';

/** Home tiles that repeat the Logbook's passage figures, and the hours each progress tile covers. */
const PASSAGE_WIDGETS = ['widget:dtg', 'widget:progress-1h', 'widget:progress-24h'];
const PROGRESS_WIDGET_HOURS: Record<string, number> = {
  'widget:progress-1h': 1,
  'widget:progress-24h': 24,
};

const GROUP_LABELS: Record<DashboardGroup, string> = {
  do: 'Do',
  know: 'Know',
  fix: 'Fix',
  more: 'More',
  widgets: 'Widgets',
};

@Component({
  selector: 'app-home',
  templateUrl: './home.page.html',
  styleUrls: ['./home.page.scss'],
  standalone: false,
})
export class HomePage {
  editing = false;
  addOpen = false;
  heroFull = true;
  reordering = false;
  dragId: string | null = null;

  readonly content = inject(ContentService);
  readonly readerView = inject(ReaderViewService);
  readonly alarms = inject(AlarmBannerService);

  private readonly destroyRef = inject(DestroyRef);
  private readonly live = inject(InstrumentLiveService);
  private readonly history = inject(InstrumentHistoryService);
  private readonly logbook = inject(LogbookService);
  private readonly sampler = inject(LogbookSamplerService);
  private readonly levels = inject(LevelsService);
  private readonly fuelCurve = inject(FuelCurveSettingsService);
  private readonly fuelMotion = inject(FuelMotionService);
  private readonly polar = inject(PolarService);
  private readonly waveMonitor = inject(WaveEstimatorService);
  private readonly layouts = inject(DashboardLayoutService);
  private readonly routes = inject(VesselRouteService);
  private readonly vesselContext = inject(VesselContextService);
  private readonly skSettings = inject(SignalKSettingsService);
  private readonly sk = inject(SignalKService);
  private readonly progress = inject(ProgressService);
  private readonly router = inject(Router);
  private readonly signalKOn = signal(false);
  private skState: SignalKConnectionState = 'disconnected';
  private dragPointerId: number | null = null;

  readonly essentials = toSignal(this.live.essentials$, { initialValue: EMPTY_SAIL_ESSENTIALS });
  readonly wind = toSignal(this.live.wind$, { initialValue: EMPTY_WIND_STEER });
  readonly passage = toSignal(this.logbook.passage$, { initialValue: this.logbook.passage$.value });
  readonly fix = toSignal(this.sampler.reading$, { initialValue: emptyReading() });
  readonly polarWindows = toSignal(this.polar.windows$, { initialValue: EMPTY_POLAR_WINDOWS });
  readonly waveState = toSignal(this.waveMonitor.state$, { initialValue: this.waveMonitor.current });
  private readonly levelsState = toSignal(this.levels.state$, { initialValue: this.levels.current });
  private readonly curve = toSignal(this.fuelCurve.settings$, { initialValue: this.fuelCurve.current });
  private readonly motion = toSignal(this.fuelMotion.state$, { initialValue: this.fuelMotion.current });
  /** Progress toward the destination by window hours, refreshed on each track sample rather than each delta. */
  private readonly progressNm = signal<Record<number, number | null>>({});

  constructor() {
    this.heroFull = !this.heroWasSeen();
    this.skSettings.url$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((url) => {
      this.signalKOn.set(!!url.trim());
    });
    this.sk.state$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((state) => {
      this.skState = state;
    });
    void this.sampler.start();
    merge(this.sampler.tick$, this.logbook.passage$)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.refreshProgress());
  }

  ionViewDidEnter(): void {
    try {
      localStorage.setItem(HERO_SEEN, '1');
    } catch {
      /* next launch can show the full welcome again */
    }
  }

  onHeroScroll(event: CustomEvent<{ scrollTop?: number }>): void {
    if ((event.detail?.scrollTop ?? 0) > 48) {
      this.heroFull = false;
    }
  }

  tiles(): DashboardItem[] {
    const view = this.readerView.view();
    const catalog = this.catalog();
    const ids = layoutIds(
      this.layouts.saved(this.vesselContext.vesselSlug, view),
      view,
      catalog,
      this.signalKOn(),
    );
    return resolveDashboard(ids, catalog, view);
  }

  addGroups(): Array<{ label: string; topics: DashboardItem[] }> {
    const view = this.readerView.view();
    const available = visibleItems(this.catalog(), view);
    const groups: DashboardGroup[] = ['do', 'know', 'fix', 'more', 'widgets'];
    return groups
      .map((group) => ({
        label: GROUP_LABELS[group],
        topics: available.filter((item) => item.group === group && !item.parentId),
      }))
      .filter((group) => group.topics.length > 0);
  }

  children(parent: DashboardItem): DashboardItem[] {
    return visibleItems(this.catalog(), this.readerView.view()).filter((item) => item.parentId === parent.id);
  }

  placed(item: DashboardItem): boolean {
    return this.tiles().some((tile) => tile.id === item.id);
  }

  toggleEdit(): void {
    this.editing = !this.editing;
    if (!this.editing) {
      this.addOpen = false;
      this.clearReorder();
    }
  }

  trackTile(_index: number, item: DashboardItem): string {
    return item.id;
  }

  trackGroup(_index: number, group: { label: string }): string {
    return group.label;
  }

  add(item: DashboardItem): void {
    if (this.placed(item)) {
      return;
    }
    this.persist([...this.tiles().map((tile) => tile.id), item.id]);
  }

  remove(item: DashboardItem): void {
    this.persist(this.tiles().filter((tile) => tile.id !== item.id).map((tile) => tile.id));
  }

  reset(): void {
    this.layouts.reset(this.vesselContext.vesselSlug, this.readerView.view());
  }

  showTile(item: DashboardItem): boolean {
    if (item.id === 'widget:vmc' && !this.editing && !passageIsActive(this.passage() ?? null)) {
      return false;
    }
    if (item.kind === 'widget' && item.id !== 'widget:rules' && !this.liveConfigured() && !this.editing) {
      return false;
    }
    return true;
  }

  showConnectCard(): boolean {
    return !this.liveConfigured() && this.tiles().some((item) => item.kind === 'widget' && item.id !== 'widget:rules');
  }

  reorderStart(index: number, event: PointerEvent): void {
    if (!this.editing || event.button !== 0) {
      return;
    }
    const id = this.tiles()[index]?.id;
    if (!id) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.dragId = id;
    this.dragPointerId = event.pointerId;
    this.reordering = true;
  }

  @HostListener('document:pointermove', ['$event'])
  onReorderMove(event: PointerEvent): void {
    if (!this.reordering || event.pointerId !== this.dragPointerId || !this.dragId) {
      return;
    }
    const target = this.tileIndexAt(event.clientX, event.clientY);
    if (target == null) {
      return;
    }
    this.moveDragTo(target);
  }

  @HostListener('document:pointerup', ['$event'])
  @HostListener('document:pointercancel', ['$event'])
  onReorderEnd(event: PointerEvent): void {
    if (!this.reordering || event.pointerId !== this.dragPointerId) {
      return;
    }
    this.clearReorder();
  }

  connectionLabel(): string {
    if (!this.liveConfigured()) {
      return 'Signal K not set';
    }
    switch (this.skState) {
      case 'connected':
        return 'Signal K live';
      case 'connecting':
        return 'Signal K connecting';
      case 'error':
        return 'Signal K offline';
      default:
        return 'Signal K offline';
    }
  }

  nextChecklist(): { title: string; route: string; label: string } | null {
    const view = this.readerView.view();
    for (const section of this.content.bootstrap.ui.doMenu) {
      for (const item of section.items) {
        if (item.progressType !== 'checklist' || !this.content.checklistVisible(item.key, view)) {
          continue;
        }
        const state = this.progress.checklistProgress(
          item.key,
          this.content.getChecklist(item.key),
          view,
        );
        if (state.total > 0 && state.done < state.total) {
          return {
            title: item.title,
            route: item.route,
            label: `${state.done} of ${state.total}`,
          };
        }
      }
    }
    return null;
  }

  openConnection(): void {
    void this.routes.navigateTabs('more', this.liveConfigured() ? 'sail' : 'settings');
  }

  openAlarm(notice: AlarmNotice): void {
    void this.routes.navigateTabs(...notice.route);
  }

  openChecklist(route: string): void {
    void this.router.navigateByUrl(this.routes.resolveAppUrl(route));
  }

  open(item: DashboardItem): void {
    if (this.editing) {
      return;
    }
    if (item.id === 'widget:polar') {
      void this.routes.navigateTabs('more', 'polar');
      return;
    }
    if (item.id === 'widget:waves') {
      void this.routes.navigateTabs('waves');
      return;
    }
    if (item.id === 'widget:fuel-range' || item.id.startsWith('widget:level:')) {
      void this.routes.navigateTabs('more', 'levels');
      return;
    }
    if (PASSAGE_WIDGETS.includes(item.id)) {
      void this.routes.navigateTabs('more', 'logbook');
      return;
    }
    if (item.kind === 'widget' && item.id !== 'widget:rules') {
      this.openLive();
      return;
    }
    void this.routes.navigateTabsWithExtras(item.segments, item.query ? { queryParams: item.query } : undefined);
  }

  reading(id: string): string | null {
    const level = levelWidgetValue(this.levels.current, id);
    if (level != null) {
      return level;
    }
    const wind = this.wind();
    switch (id) {
      case 'widget:depth':
        return this.depthLabel();
      case 'widget:speed':
        return this.speedLabel();
      case 'widget:aws':
        return freshKnots(wind.aws, wind.awsFresh);
      case 'widget:tws':
        return freshKnots(wind.tws, wind.twsFresh);
      case 'widget:awa':
        return freshDegrees(wind.awa, wind.awaFresh);
      case 'widget:twa':
        return freshDegrees(wind.twa, wind.twaFresh);
      case 'widget:heading':
        return formatBearing(wind.heading, wind.headingRef, wind.variation, wind.headingFresh);
      case 'widget:cog':
        return formatBearing(wind.cog, wind.cogRef, wind.variation, wind.cogFresh);
      case 'widget:sog': {
        const sog = this.essentials().sogKnots;
        return sog === null ? '—' : `${sog.toFixed(1)} kn`;
      }
      case 'widget:vmg':
        return this.madeGoodLabel(liveVmgKn(this.essentials(), this.wind()));
      case 'widget:vmc':
        return this.madeGoodLabel(liveVmcKn(
          this.essentials(),
          this.wind(),
          this.fix().position,
          this.passage() ?? null,
        ));
      case 'widget:dtg': {
        const nm = destinationDistanceNm(this.fix().position, this.passage() ?? null);
        return nm == null ? '—' : `${nm.toFixed(1)} nm`;
      }
      case 'widget:progress-1h':
      case 'widget:progress-24h':
        return formatProgressNm(this.progressNm()[PROGRESS_WIDGET_HOURS[id]] ?? null);
      default:
        return null;
    }
  }

  /** Why a passage tile shows a dash. Empty when it has a figure. */
  passageDetail(id: string): string {
    if (!PASSAGE_WIDGETS.includes(id)) return '';
    const passage = this.passage() ?? null;
    if (!passageDestination(passage)) return 'No destination set';
    if (!this.fix().position) return 'No position';
    const hours = PROGRESS_WIDGET_HOURS[id];
    if (hours == null) return '';
    if (!passage?.departedAt) return 'Not departed';
    if (passage.arrivedAt) return 'Arrived';
    if (this.progressNm()[hours] == null) return `No track from ${hours} h ago`;
    return '';
  }

  private refreshProgress(): void {
    const passage = this.logbook.passage$.value;
    const position = this.sampler.snapshot.position;
    const next: Record<number, number | null> = {};
    if (passageIsActive(passage) && position) {
      const nowMs = Date.now();
      const samples = this.sampler.samplesSince(nowMs - PROGRESS_TRACK_MS);
      for (const hours of Object.values(PROGRESS_WIDGET_HOURS)) {
        next[hours] = progressToDestinationNm(samples, position, passage, nowMs, hours);
      }
    }
    this.progressNm.set(next);
  }

  fuelRange(): FuelRangeView {
    const motion = this.motion() ?? emptyFuelMotion();
    return fuelRangeView({
      curve: this.curve() ?? emptyFuelCurve(),
      engines: motion.engines,
      sogKn: motion.sogKn,
      tanks: (this.levelsState() ?? this.levels.current).tanks,
    });
  }

  polarRows(): Array<{ minutes: PolarWindowMinutes; pct: string }> {
    const windows = this.polarWindows();
    return POLAR_WINDOW_MINUTES.map((minutes) => {
      const pct = windows[minutes].polarPct;
      return { minutes, pct: pct === null ? '—' : `${pct.toFixed(0)}%` };
    });
  }

  depthLabel(): string {
    const depth = this.essentials().depthM;
    return depth === null ? '—' : `${depth.toFixed(1)} m`;
  }

  speedLabel(): string {
    const live = this.essentials();
    if (live.speedKn === null) {
      return '—';
    }
    const source = live.speedSource === 'sog' ? 'SOG' : live.speedSource === 'stw' ? 'STW' : '';
    return source ? `${live.speedKn.toFixed(1)} kn ${source}` : `${live.speedKn.toFixed(1)} kn`;
  }

  windSpeedLabel(): string {
    const wind = this.wind();
    if (wind.twsFresh) {
      return `${wind.tws.toFixed(1)} kn`;
    }
    if (wind.awsFresh) {
      return `${wind.aws.toFixed(1)} kn`;
    }
    return '—';
  }

  windDetailLabel(): string {
    const wind = this.wind();
    if (wind.twsFresh || wind.twaFresh) {
      return windParts('TWS', wind.twsFresh, 'TWA', wind.twaFresh ? wind.twa : null);
    }
    if (wind.awsFresh || wind.awaFresh) {
      return windParts('AWS', wind.awsFresh, 'AWA', wind.awaFresh ? wind.awa : null);
    }
    return '';
  }

  liveConfigured(): boolean {
    return this.signalKOn();
  }

  liveStale(): boolean {
    return this.essentials().stale;
  }

  widgetStale(item: DashboardItem): boolean {
    if (item.id.startsWith('widget:level:') || item.id === 'widget:rules' || item.id === 'widget:fuel-range') {
      return false;
    }
    if (item.id === 'widget:waves') return this.waveStale();
    return item.kind === 'widget' && this.liveStale();
  }

  waveRows(): Array<{ label: string; value: string }> {
    const estimate = this.waveState().estimate;
    if (!estimate || estimate.status !== 'ok') {
      return [
        { label: 'Hs', value: '—' },
        { label: 'Period', value: '—' },
        { label: 'From', value: '—' },
      ];
    }
    return [
      { label: 'Hs', value: formatMetres(estimate.hs) },
      { label: 'Period', value: formatSeconds(estimate.tpTrue) },
      { label: 'From', value: formatFrom(estimate.dirFromTrue) },
    ];
  }

  waveDetail(): string {
    const state = this.waveState();
    const estimate = state.estimate;
    if (estimate?.status === 'ok') {
      if (estimate.ambiguous) return 'Direction still ambiguous';
      const sea = seaStateLabel(estimate.dirTravelBow);
      return estimate.confidence === 'low' && sea ? `${sea} · low confidence` : sea;
    }
    if (estimate?.status === 'skipped' && estimate.reason) return estimate.reason;
    const have = Math.round(state.collectedS / 60);
    const need = Math.round(state.windowS / 60);
    if (have <= 0) return 'Waiting for pitch and roll';
    return `Collecting ${have} of ${need} min`;
  }

  private waveStale(): boolean {
    const estimate = this.waveState().estimate;
    if (!estimate || estimate.status !== 'ok') return false;
    return Date.now() - estimate.time > 20 * 60 * 1000;
  }

  sparkRole(id: string): HistoryRole | null {
    switch (id) {
      case 'widget:depth':
        return 'depth';
      case 'widget:speed':
        return 'speed';
      case 'widget:sog':
        return 'sog';
      case 'widget:aws':
        return 'aws';
      case 'widget:tws':
        return 'tws';
      case 'widget:vmg':
        return 'vmg';
      case 'widget:vmc':
        return 'vmc';
      case 'widget:wind':
        return this.wind().twsFresh ? 'tws' : 'aws';
      default:
        return null;
    }
  }

  trace(role: HistoryRole): readonly number[] {
    return this.history.history(role);
  }

  /**
   * Compass bearings for the angle dial. North is up.
   * AWA is off the bow, so the current heading swings it onto the compass.
   * Heading, COG, and TWA are already compass directions. Port and starboard
   * are measured from the bow.
   */
  windDial(id: string): { bearings: readonly number[]; current: number | null; heading: number | null } | null {
    const wind = this.wind();
    const heading = wind.headingFresh && Number.isFinite(wind.heading) ? wind.heading : null;
    const compass = (value: number, fresh: boolean): number | null => (
      fresh && Number.isFinite(value) ? normalizeAngleDeg(value) : null
    );
    if (id === 'widget:awa') {
      const bearings = heading == null
        ? []
        : this.trace('awa').map((angle) => normalizeAngleDeg(heading + angle));
      const current = heading != null && wind.awaFresh && Number.isFinite(wind.awa)
        ? normalizeAngleDeg(heading + wind.awa)
        : null;
      return { bearings, current, heading };
    }
    if (id === 'widget:twa') {
      return { bearings: this.trace('twa'), current: compass(wind.twa, wind.twaFresh), heading };
    }
    // Heading and COG are read as magnetic, so their dials are drawn against
    // magnetic north too: the trace, the current mark, and the bow markers
    // all move by the same variation, and the arc keeps its shape.
    const shown = (deg: number, ref: typeof wind.headingRef) => displayBearing(deg, ref, wind.variation).deg;
    const shownHeading = heading == null ? null : shown(heading, wind.headingRef);
    if (id === 'widget:heading') {
      return {
        bearings: this.trace('heading').map((deg) => shown(deg, wind.headingRef)),
        current: wind.headingFresh && Number.isFinite(wind.heading) ? shown(wind.heading, wind.headingRef) : null,
        heading: shownHeading,
      };
    }
    if (id === 'widget:cog') {
      return {
        bearings: this.trace('cog').map((deg) => shown(deg, wind.cogRef)),
        current: wind.cogFresh && Number.isFinite(wind.cog) ? shown(wind.cog, wind.cogRef) : null,
        heading: shownHeading,
      };
    }
    return null;
  }

  /** Fuel level or battery charge, 0–100. Null hides the arc. */
  gaugeValue(id: string): number | null {
    const ref = parseLevelWidgetId(id);
    if (!ref || (ref.kind !== 'fuel' && ref.kind !== 'battery')) {
      return null;
    }
    const state = this.levelsState() ?? this.levels.current;
    if (ref.kind === 'battery') {
      const battery = state.batteries.find((item) => item.id === ref.id);
      return battery?.stateOfCharge == null ? null : battery.stateOfCharge * 100;
    }
    const tank = state.tanks.find((item) => item.kind === 'fuel' && item.id === ref.id);
    return tank?.level == null ? null : tank.level * 100;
  }

  widgetLink(id: string): string {
    if (id === 'widget:polar') return 'Open Polar';
    if (id === 'widget:waves') return 'Open Waves';
    if (id === 'widget:fuel-range' || id.startsWith('widget:level:')) return 'Open Levels';
    if (PASSAGE_WIDGETS.includes(id)) return 'Open Logbook';
    return 'Open Sail';
  }

  private madeGoodLabel(kn: number | null): string {
    return kn == null ? '—' : `${kn.toFixed(1)} kn`;
  }

  private openLive(): void {
    if (this.signalKOn()) {
      void this.routes.navigateTabs('more', 'sail');
      return;
    }
    void this.routes.navigateTabs('more', 'settings');
  }

  private heroWasSeen(): boolean {
    try {
      return localStorage.getItem(HERO_SEEN) === '1';
    } catch {
      return false;
    }
  }

  private persist(ids: string[]): void {
    this.layouts.save(this.vesselContext.vesselSlug, this.readerView.view(), ids);
  }

  private moveDragTo(target: number): void {
    const items = this.tiles();
    const from = items.findIndex((item) => item.id === this.dragId);
    if (from < 0 || from === target) {
      return;
    }
    const next = items.slice();
    const [moved] = next.splice(from, 1);
    next.splice(target, 0, moved);
    this.persist(next.map((item) => item.id));
  }

  private tileIndexAt(x: number, y: number): number | null {
    // Ionic's shadow hosts swallow elementFromPoint, so use the chip boxes.
    const cells = document.querySelectorAll<HTMLElement>('.dash-cell[data-tile-index]');
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      const rect = cell.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
        continue;
      }
      const index = cell.getAttribute('data-tile-index');
      if (index != null && /^\d+$/.test(index)) {
        return Number(index);
      }
    }
    return null;
  }

  private clearReorder(): void {
    this.reordering = false;
    this.dragId = null;
    this.dragPointerId = null;
  }

  ruleSections() {
    return this.content.visibleHomeRuleSections(this.readerView.view());
  }

  private catalog(): DashboardItem[] {
    const ui = this.content.bootstrap.ui;
    const learn = resolveLearnPath(
      ui.learnPath,
      ui.systemOrder,
      Object.keys(this.content.bootstrap.checklists),
    );
    return [
      ...buildDashboardCatalog({
        vesselType: this.content.bootstrap.branding.vesselType,
        systems: this.content.getSystemsOrdered().map((system) => ({
          id: system.id,
          title: system.title,
          icon: system.icon,
          subtitle: system.subtitle,
          sections: system.sections,
        })),
        doMenu: ui.doMenu.map((section) => ({
          items: section.items.map((item) => ({
            key: item.key,
            title: item.title,
            subtitle: item.subtitle,
            icon: item.icon,
            progressType: item.progressType,
            crewOnly: this.content.bootstrap.checklists[item.key]?.audience === 'crew',
          })),
        })),
        learnAvailable: learn.length > 0,
        rulesAvailable: this.ruleSections().length > 0,
      }),
      ...levelDashboardItems(this.levels.current),
    ];
  }
}

const EMPTY_POLAR_WINDOW: PolarWindowAverages = {
  twaDeg: null,
  twsKnots: null,
  polarPct: null,
  sampleCount: 0,
};

const EMPTY_POLAR_WINDOWS: PolarWindowSet = {
  15: EMPTY_POLAR_WINDOW,
  30: EMPTY_POLAR_WINDOW,
  60: EMPTY_POLAR_WINDOW,
};

function freshKnots(knots: number, fresh: boolean): string {
  return fresh ? `${knots.toFixed(1)} kn` : '—';
}

function freshDegrees(degrees: number, fresh: boolean): string {
  return fresh ? `${Math.round(degrees)}°` : '—';
}

function windParts(speedName: string, speedFresh: boolean, angleName: string, angle: number | null): string {
  const parts: string[] = [];
  if (speedFresh) {
    parts.push(speedName);
  }
  if (angle !== null) {
    parts.push(`${angleName} ${Math.round(angle)}°`);
  }
  return parts.join(' · ');
}
