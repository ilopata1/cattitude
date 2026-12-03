import { Injectable, inject } from '@angular/core';
import { Subscription } from 'rxjs';
import { formatCurrentSails, normalizeSailConfiguration, sailPlansDiffer } from '../guide/current-sail';
import { holdSailAdvice } from '../logbook/logbook-math';
import { EMPTY_WIND_STEER, WindSteerLive } from '../models/instrument-map.model';
import { POLAR_WINDOW_MINUTES, PolarWindowMinutes } from '../models/polar.model';
import { formatBearing } from '../nav/magnetic';
import { TackAdvice } from '../nav/tack-advisor';
import { TackWindowResult, evaluateTackWindow } from '../nav/tack-window';
import { CurrentSailService } from './current-sail.service';
import { InstrumentLiveService } from './instrument-live.service';
import { LogbookSamplerService } from './logbook-sampler.service';
import { LogbookService } from './logbook.service';
import { NotificationBridgeService } from './notification-bridge.service';
import { PolarService } from './polar.service';
import { SailCourseService } from './sail-course.service';
import { SailPlanService } from './sail-plan.service';
import { SailAdviceLine, TackAdviceLine, sailAdviceText, tackAdviceGroupText } from './sail-watch-text';
import { TackMemory, coordinateSailAlerts, decideSailWindows, decideTackWindows } from './sail-watch';

/**
 * Compares the sails the crew entered with the 15-, 30-, and 60-minute polar
 * recommendations, and, while a passage is under way, asks whether the other
 * tack or gybe would make at least half a knot more VMC toward the next mark.
 *
 * Samples are kept on the boat, so the windows keep filling while this app is
 * closed. A longer window stays quiet until every shorter window is covered.
 * Each window decides on its own, but sail and tack advice share one clock:
 * whatever is due at once goes out as one notification, and notifications are
 * at least 15 minutes apart. Windows that agree are stated once in that
 * notification (see sail-watch-text). Advice waits until she has way on, and stays quiet
 * while she is moored or anchored.
 */
@Injectable({ providedIn: 'root' })
export class SailWatchService {
  private readonly polar = inject(PolarService);
  private readonly currentSails = inject(CurrentSailService);
  private readonly sampler = inject(LogbookSamplerService);
  private readonly sailPlans = inject(SailPlanService);
  private readonly sailCourse = inject(SailCourseService);
  private readonly logbook = inject(LogbookService);
  private readonly instruments = inject(InstrumentLiveService);
  private readonly notifications = inject(NotificationBridgeService);
  private readonly lastNotified = new Map<PolarWindowMinutes, string | null>();
  private readonly lastTack = new Map<PolarWindowMinutes, TackMemory | null>();
  private lastAlertAt: number | null = null;
  private wind: WindSteerLive = EMPTY_WIND_STEER;
  private started = false;
  private subs: Subscription[] = [];

  ensureRunning(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.polar.start();
    void this.sampler.start();
    this.subs.push(
      this.instruments.wind$.subscribe(wind => { this.wind = wind; }),
      this.polar.windows$.subscribe(() => this.evaluate()),
      this.sailPlans.plan$.subscribe(() => this.evaluate()),
      this.logbook.passage$.subscribe(() => this.evaluate()),
      this.currentSails.changed$.subscribe(() => this.evaluate()),
      this.sampler.reading$.subscribe(() => this.evaluate()),
    );
  }

  private evaluate(): void {
    const reading = this.sampler.snapshot;
    if (holdSailAdvice(reading)) {
      return;
    }
    const nowMs = Date.now();
    const plan = this.sailPlans.plan;
    const current = this.currentSails.selection();
    const context = {
      plan,
      selection: current,
      position: reading.position,
      passage: this.logbook.passage$.value,
      targetKn: (twa: number, tws: number) => this.polar.targetKnots(twa, tws),
    };
    const sailSnapshots = POLAR_WINDOW_MINUTES.map(minutes => {
      const covered = this.polar.windowCovered(minutes);
      const average = this.polar.windows[minutes];
      const advice = covered
        ? this.sailCourse.advise(minutes, average, this.logbook.passage$.value)
        : null;
      const recommended = advice && !advice.empty ? advice.primary : '';
      return {
        minutes,
        covered,
        sailsDiffer: covered && sailPlansDiffer(current, recommended, plan),
        recommendedKey: normalizeSailConfiguration(recommended),
        recommended,
        markName: advice && !advice.empty ? advice.course?.markName ?? null : null,
      };
    });
    const tackResults = new Map<PolarWindowMinutes, TackWindowResult | null>();
    const tackSnapshots = POLAR_WINDOW_MINUTES.map(minutes => {
      const covered = this.polar.windowCovered(minutes);
      const result = covered ? evaluateTackWindow(this.polar.windows[minutes], context) : null;
      tackResults.set(minutes, result);
      return { minutes, covered, evaluation: result?.evaluation ?? null };
    });

    const coordinated = coordinateSailAlerts(
      decideSailWindows(sailSnapshots, this.lastNotified),
      this.lastNotified,
      decideTackWindows(tackSnapshots, this.lastTack, nowMs),
      this.lastTack,
      this.lastAlertAt,
      nowMs,
    );
    coordinated.sailMemory.forEach(item => this.lastNotified.set(item.minutes, item.remembered));
    coordinated.tackMemory.forEach(item => this.lastTack.set(item.minutes, item.remembered));
    this.lastAlertAt = coordinated.lastAlertAt;

    const sailLines: SailAdviceLine[] = [];
    for (const minutes of coordinated.sendSail) {
      const snapshot = sailSnapshots.find(item => item.minutes === minutes);
      if (!snapshot) continue;
      sailLines.push({ minutes, recommended: snapshot.recommended, markName: snapshot.markName });
    }
    const tackLines: TackAdviceLine[] = [];
    for (const minutes of coordinated.sendTack) {
      const result = tackResults.get(minutes);
      const advice = result?.evaluation.advice;
      if (!result || !advice) continue;
      const headingText = formatBearing(advice.headingDeg, 'true', this.wind.variation, true);
      tackLines.push({ minutes, advice, markName: result.markName, headingText });
    }
    const tackAdvice = tackLines.map(line => line.advice);
    const lines = [
      sailAdviceText(sailLines, formatCurrentSails(current)),
      tackAdviceGroupText(tackLines),
    ].filter(Boolean);
    if (!lines.length) {
      return;
    }
    this.notifications.notifyAppEvent(
      'sail-plan.advice',
      alertTitle(coordinated.sendSail.length > 0, tackAdvice),
      lines.join('\n'),
    );
  }
}

function alertTitle(sail: boolean, tack: readonly TackAdvice[]): string {
  if (!tack.length) return 'Sail plan';
  const word = tack[0].maneuver === 'tack' ? 'Tack' : 'Gybe';
  if (sail || tack.some(item => item.sailChange)) return `${word} and sail change`;
  return word;
}
