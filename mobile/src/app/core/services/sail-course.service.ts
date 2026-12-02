import { Injectable, inject } from '@angular/core';
import { Passage } from '../models/logbook.model';
import { PolarWindowAverages, PolarWindowMinutes } from '../models/polar.model';
import { SailAdvice } from '../models/sail-plan.model';
import { LogbookSamplerService } from './logbook-sampler.service';
import { PolarService } from './polar.service';
import { SailPlanService } from './sail-plan.service';
import { chooseVmcAngle, formatVmcHint, sailCourse } from './sail-plan-vmc';

/**
 * Sail plan advice for one polar window.
 *
 * While a passage is active, the chart is read at the angle with the best VMC
 * toward the next mark. With no passage, or without a position, wind direction,
 * or polar, it is read at the window's mean true wind angle as before.
 *
 * The passage is passed in rather than read here, so the logbook can use this
 * service without a circular dependency.
 */
@Injectable({ providedIn: 'root' })
export class SailCourseService {
  private readonly sampler = inject(LogbookSamplerService);
  private readonly polar = inject(PolarService);
  private readonly sailPlans = inject(SailPlanService);
  /** Last VMC angle per window, so a polar with two near-equal peaks does not flip between them. */
  private readonly lastTwa = new Map<PolarWindowMinutes, number>();

  advise(minutes: PolarWindowMinutes, average: PolarWindowAverages, passage: Passage | null): SailAdvice | null {
    const tws = average.twsKnots;
    if (average.twaDeg !== null && tws !== null) {
      const course = sailCourse(
        passage,
        this.sampler.snapshot.position,
        this.sampler.meanTwdDeg(minutes * 60 * 1000),
      );
      const range = this.polar.twaRange();
      if (course && range) {
        const choice = chooseVmcAngle(
          course,
          tws,
          (twa, speed) => this.polar.targetKnots(twa, speed),
          range,
          this.lastTwa.get(minutes) ?? null,
        );
        if (choice) {
          this.lastTwa.set(minutes, choice.sailTwaDeg);
          const advice = this.sailPlans.advise(choice.sailTwaDeg, tws, average.polarPct);
          return advice && !advice.empty ? { ...advice, course: { ...choice, hint: formatVmcHint(choice) } } : advice;
        }
      }
    }
    this.lastTwa.delete(minutes);
    return this.sailPlans.advise(average.twaDeg, average.twsKnots, average.polarPct);
  }
}
