import {
  ChangeDetectionStrategy, ChangeDetectorRef,
  Component, OnDestroy, OnInit, inject,
} from '@angular/core';
import { Subscription } from 'rxjs';
import {
  POLAR_WINDOW_MINUTES,
  PolarLiveState,
  PolarSample,
  PolarWindowAverages,
  PolarWindowMinutes,
  PolarWindowSet,
} from '../../core/models/polar.model';
import { PolarService } from '../../core/services/polar.service';
import { POLAR_BUFFER_MS, holdWindowDisplay, HeldWindow } from '../../core/services/polar-window';
import { SignalKService } from '../../core/services/signal-k.service';
import { MAIN_REEF_OPTIONS, MainReef, headsailOptions, isMainReef } from '../../core/guide/current-sail';
import { holdSailAdvice } from '../../core/logbook/logbook-math';
import { SailAdvice, formatBand } from '../../core/models/sail-plan.model';
import { CurrentSailService } from '../../core/services/current-sail.service';
import { LogbookSamplerService } from '../../core/services/logbook-sampler.service';
import { SailPlanService } from '../../core/services/sail-plan.service';
import { SailCourseService } from '../../core/services/sail-course.service';
import { LogbookService } from '../../core/services/logbook.service';
import { VesselContextService } from '../../core/services/vessel-context.service';

const WINDOW_MS = POLAR_BUFFER_MS;
/** One bar per minute. Ten-second bars are too thin to read across an hour. */
const BUCKET_MS = 60_000;
const BUCKET_COUNT = WINDOW_MS / BUCKET_MS;
const EMPTY_WINDOW: PolarWindowAverages = {
  twaDeg: null,
  twsKnots: null,
  polarPct: null,
  sampleCount: 0,
};

export interface PerfBar {
  x: number;
  h: number;
  value: number;
  color: string;
}

export interface PolarWindowAssessment {
  minutes: PolarWindowMinutes;
  avg: PolarWindowAverages;
  advice: SailAdvice | null;
  /** False until samples span this window and the newest sample is still fresh. */
  covered: boolean;
}

@Component({
  selector: 'app-polar',
  templateUrl: './polar.page.html',
  styleUrls: ['./polar.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'helm-screen' },
  standalone: false,
})
export class PolarPage implements OnInit, OnDestroy {

  live: PolarLiveState = {
    stwKnots: null,
    boatSpeedSource: null,
    twsKnots: null,
    twaDeg: null,
    targetKnots: null,
    instantPolarPct: null,
    lastUpdate: null,
    stale: true,
  };

  skConnected = false;
  /** True while sail-plan advice waits for way on, or for her to leave the dock. */
  holdSailPlan = true;
  windows: PolarWindowAssessment[] = POLAR_WINDOW_MINUTES.map(minutes => this.emptyAssessment(minutes));

  /** Original viewBox sizing — CSS uses width:100%; height:auto. */
  readonly chartW = 320;
  readonly chartH = 160;
  readonly padL = 34;
  readonly padR = 10;
  readonly padT = 10;
  readonly padB = 24;
  readonly yMax = 150;
  readonly yTicks = [0, 50, 75, 100, 150];
  readonly chartMinutes = WINDOW_MS / 60_000;

  bars: PerfBar[] = [];
  readonly mainReefOptions = MAIN_REEF_OPTIONS;

  private readonly polar = inject(PolarService);
  private readonly sk = inject(SignalKService);
  private readonly sampler = inject(LogbookSamplerService);
  private readonly sailPlans = inject(SailPlanService);
  private readonly sailCourse = inject(SailCourseService);
  private readonly logbook = inject(LogbookService);
  private readonly currentSails = inject(CurrentSailService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly vesselContext = inject(VesselContextService);
  private samples: PolarSample[] = [];
  private readonly heldWindows = new Map<PolarWindowMinutes, HeldWindow<PolarWindowAssessment>>();
  private windowSet: PolarWindowSet = {
    15: EMPTY_WINDOW,
    30: EMPTY_WINDOW,
    60: EMPTY_WINDOW,
  };
  private subs: Subscription[] = [];

  get sailPlanLink(): string {
    return `/v/${this.vesselContext.vesselSlug}/tabs/more/settings/sail-plan`;
  }

  ngOnInit(): void {
    void this.sampler.start();
    this.subs.push(
      this.sk.connected$.subscribe(c => {
        this.skConnected = c;
        this.cdr.markForCheck();
      }),
      this.sampler.reading$.subscribe(() => {
        this.notePropulsion();
        this.cdr.markForCheck();
      }),
      this.currentSails.changed$.subscribe(() => {
        this.notePropulsion();
        this.cdr.markForCheck();
      }),
      this.polar.live$.subscribe(live => {
        this.live = live;
        this.cdr.markForCheck();
      }),
      this.polar.windows$.subscribe(set => {
        this.windowSet = set;
        this.refreshAssessments();
        this.cdr.markForCheck();
      }),
      this.polar.samples$.subscribe(samples => {
        this.samples = samples;
        this.rebuildChart();
        this.cdr.markForCheck();
      }),
      this.logbook.passage$.subscribe(() => {
        this.refreshAssessments();
        this.cdr.markForCheck();
      }),
      this.sailPlans.plan$.subscribe(() => {
        this.refreshAssessments();
        this.cdr.markForCheck();
      }),
    );
  }

  ngOnDestroy(): void {
    this.subs.forEach(s => s.unsubscribe());
  }

  get plotW(): number {
    return this.chartW - this.padL - this.padR;
  }

  get plotH(): number {
    return this.chartH - this.padT - this.padB;
  }

  barX(bar: PerfBar): number {
    const slot = this.plotW / BUCKET_COUNT;
    return this.padL + bar.x * this.plotW + slot * 0.1;
  }

  barWidth(): number {
    return (this.plotW / BUCKET_COUNT) * 0.8;
  }

  barY(bar: PerfBar): number {
    return this.padT + this.plotH - Math.min(bar.h, 1) * this.plotH;
  }

  barHeight(bar: PerfBar): number {
    return Math.max(0, Math.min(bar.h, 1) * this.plotH);
  }

  yToSvg(pct: number): number {
    return this.padT + this.plotH - (pct / this.yMax) * this.plotH;
  }

  formatKnots(value: number | null): string {
    return value === null ? '—' : `${value.toFixed(1)} kn`;
  }

  formatDeg(value: number | null): string {
    return value === null ? '—' : `${value.toFixed(0)}°`;
  }

  formatPct(value: number | null): string {
    return value === null ? '—' : `${value.toFixed(0)}%`;
  }

  formatBand = formatBand;

  get collectingWind(): boolean {
    return this.live.twaDeg !== null && this.live.twsKnots !== null && !this.live.stale;
  }

  get boatSpeedLabel(): string {
    switch (this.live.boatSpeedSource) {
      case 'stw':
        return 'STW';
      case 'sog':
        return 'SOG';
      default:
        return 'Speed';
    }
  }

  headsailChoices(): string[] {
    return headsailOptions(this.sailPlans.plan);
  }

  selectedMain(): MainReef | '' {
    return this.currentSails.selection().main;
  }

  selectedHeadsail(): string {
    const headsail = this.currentSails.selection().headsail;
    return this.headsailChoices().includes(headsail) ? headsail : '';
  }

  chooseMain(value: string | null | undefined): void {
    if (!isMainReef(value) || value === this.selectedMain()) {
      return;
    }
    this.currentSails.setMain(value);
  }

  chooseHeadsail(value: string | null | undefined): void {
    const headsail = (value || '').trim();
    if (!headsail || headsail === this.selectedHeadsail() || !this.headsailChoices().includes(headsail)) {
      return;
    }
    this.currentSails.setHeadsail(headsail);
  }

  trackWindow(_: number, w: PolarWindowAssessment): PolarWindowMinutes {
    return w.minutes;
  }

  private refreshAssessments(): void {
    const now = Date.now();
    this.windows = POLAR_WINDOW_MINUTES.map(minutes => {
      const covered = this.polar.windowCovered(minutes);
      const avg = this.windowSet[minutes];
      const next: PolarWindowAssessment = {
        minutes,
        avg,
        covered,
        advice: covered && !this.holdSailPlan
          ? this.sailCourse.advise(minutes, avg, this.logbook.passage$.value)
          : null,
      };
      const held = holdWindowDisplay(next, this.heldWindows.get(minutes), now);
      if (held.held) this.heldWindows.set(minutes, held.held);
      else this.heldWindows.delete(minutes);
      return held.display;
    });
  }

  /** Moored and anchored keep the dock sentence. Other holds use the shorter one. */
  get anchored(): boolean {
    const nav = (this.sampler.snapshot.navState || '').toLowerCase();
    return nav === 'anchored' || nav === 'moored';
  }

  private notePropulsion(): void {
    const hold = holdSailAdvice(this.sampler.snapshot);
    if (hold === this.holdSailPlan) return;
    this.holdSailPlan = hold;
    this.refreshAssessments();
  }

  private emptyAssessment(minutes: PolarWindowMinutes): PolarWindowAssessment {
    return { minutes, avg: EMPTY_WINDOW, advice: null, covered: false };
  }

  /** Absolute wall-clock buckets so completed intervals stay frozen. */
  private rebuildChart(): void {
    const now = Date.now();
    const newestBucket = Math.floor(now / BUCKET_MS);
    const oldestBucket = newestBucket - (BUCKET_COUNT - 1);

    const sums = new Map<number, { sum: number; count: number }>();
    for (const sample of this.samples) {
      const key = Math.floor(sample.timestamp / BUCKET_MS);
      if (key < oldestBucket || key > newestBucket) continue;
      const entry = sums.get(key);
      if (entry) {
        entry.sum += sample.polarPct;
        entry.count += 1;
      } else {
        sums.set(key, { sum: sample.polarPct, count: 1 });
      }
    }

    this.bars = [];
    for (let i = 0; i < BUCKET_COUNT; i++) {
      const entry = sums.get(oldestBucket + i);
      if (!entry) continue;
      const value = entry.sum / entry.count;
      this.bars.push({
        x: i / BUCKET_COUNT,
        h: Math.min(value, this.yMax) / this.yMax,
        value,
        color: this.colorForPct(value),
      });
    }
  }

  private colorForPct(pct: number): string {
    if (pct < 50) return 'var(--cattitude-danger)';
    if (pct < 75) return 'var(--cattitude-warning)';
    return 'var(--cattitude-success)';
  }
}
