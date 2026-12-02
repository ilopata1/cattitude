import { Injectable, OnDestroy, inject } from '@angular/core';
import { BehaviorSubject, Subject, Subscription, interval } from 'rxjs';
import { ingestSignalK } from '../logbook/logbook-ingest';
import { mergeTrack } from '../logbook/logbook-remote';
import { LiveReading, TrackSample, emptyReading } from '../models/logbook.model';
import { LogbookStoreService } from './logbook-store.service';
import { circularMeanDeg, readingTwdDeg } from './sail-plan-vmc';
import { SignalKDelta, SignalKService } from './signal-k.service';

const SAMPLE_MS = 10_000;
const PERSIST_MS = 60_000;
const RETAIN_MS = 48 * 60 * 60 * 1000;
/** Wind direction is kept for the longest polar window. */
const TWD_RETAIN_MS = 60 * 60 * 1000;
/** A wind direction average needs a sample at least this recent. */
const TWD_FRESH_MS = 30_000;
/** And at least this many samples, about half a minute. */
const TWD_MIN_SAMPLES = 3;

@Injectable({ providedIn: 'root' })
export class LogbookSamplerService implements OnDestroy {
  private readonly sk = inject(SignalKService);
  private readonly store = inject(LogbookStoreService);

  private readonly readingSubject = new BehaviorSubject<LiveReading>(emptyReading());
  private readonly tickSubject = new Subject<void>();
  readonly reading$ = this.readingSubject.asObservable();
  readonly tick$ = this.tickSubject.asObservable();

  private reading = emptyReading();
  private samples: TrackSample[] = [];
  /** Samples the boat recorded, on this device's clock. Preferred over this device's own. */
  private boat: TrackSample[] = [];
  private subs: Subscription[] = [];
  private started = false;
  private lastPersistAt = 0;
  /** True wind direction every sample tick, for the VMC sail plan. Memory only. */
  private twd: { at: number; deg: number }[] = [];

  get snapshot(): LiveReading {
    return this.reading;
  }

  samplesSince(sinceMs: number): TrackSample[] {
    const local = this.samples.filter(sample => sample.at >= sinceMs);
    const boat = this.boat.filter(sample => sample.at >= sinceMs);
    return mergeTrack(boat, local);
  }

  /** Newest boat sample held, on this device's clock. Zero when none. */
  latestBoatAt(): number {
    return this.boat.length ? this.boat[this.boat.length - 1].at : 0;
  }

  /**
   * Mean true wind direction over the last `windowMs`, from what this device
   * has seen since it opened. Null when the newest sample is stale or there are too few.
   */
  meanTwdDeg(windowMs: number, now = Date.now()): number | null {
    const cutoff = now - windowMs;
    const recent = this.twd.filter(sample => sample.at >= cutoff && sample.at <= now);
    if (recent.length < TWD_MIN_SAMPLES) return null;
    if (now - recent[recent.length - 1].at > TWD_FRESH_MS) return null;
    return circularMeanDeg(recent.map(sample => sample.deg));
  }

  /** Add samples fetched from the boat recorder. */
  absorbBoat(samples: TrackSample[]): void {
    if (!samples.length) return;
    const cutoff = Date.now() - RETAIN_MS;
    const last = this.latestBoatAt();
    const fresh = samples.filter(sample => sample.at > last && sample.at >= cutoff);
    this.boat = [...this.boat.filter(sample => sample.at >= cutoff), ...fresh];
    this.boat.sort((a, b) => a.at - b.at);
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.subs.push(
      this.sk.delta$.subscribe(delta => this.handleDelta(delta)),
      interval(SAMPLE_MS).subscribe(() => this.sample()),
    );
    const cutoff = Date.now() - RETAIN_MS;
    try {
      this.samples = await this.store.samplesSince(cutoff);
    } catch {
      this.samples = [];
    }
  }

  ngOnDestroy(): void {
    this.subs.forEach(sub => sub.unsubscribe());
  }

  private handleDelta(delta: SignalKDelta): void {
    const context = delta.context ?? '';
    if (context.startsWith('vessels.') && this.sk.self && context !== this.sk.self) return;
    let touched = false;
    for (const update of delta.updates ?? []) {
      const at = update.timestamp ? Date.parse(update.timestamp) : Date.now();
      const nowMs = Number.isFinite(at) ? at : Date.now();
      for (const kv of update.values ?? []) {
        ingestSignalK(this.reading, kv.path, kv.value, nowMs);
        touched = true;
      }
    }
    if (touched) this.readingSubject.next(this.reading);
  }

  private sample(): void {
    const now = Date.now();
    const reading = this.reading;
    this.noteTwd(reading, now);
    const sample: TrackSample = {
      at: now,
      lat: reading.position?.lat ?? null,
      lon: reading.position?.lon ?? null,
      twsKn: reading.twsKn,
      pressureHpa: reading.pressureHpa,
      tripLogM: reading.tripLogM,
      sogKn: reading.sogKn,
    };
    const hasValue = sample.lat != null || sample.twsKn != null || sample.pressureHpa != null || sample.sogKn != null;
    if (hasValue) {
      this.samples.push(sample);
      this.pruneMemory(now);
    }
    this.tickSubject.next();
    if (hasValue && now - this.lastPersistAt >= PERSIST_MS) {
      this.lastPersistAt = now;
      void this.store.saveSample(sample).then(() => this.store.pruneSamples(now - RETAIN_MS)).catch(() => undefined);
    }
  }

  private noteTwd(reading: LiveReading, now: number): void {
    const deg = readingTwdDeg(reading, now);
    if (deg != null) this.twd.push({ at: now, deg });
    const cutoff = now - TWD_RETAIN_MS;
    while (this.twd.length && this.twd[0].at < cutoff) this.twd.shift();
  }

  private pruneMemory(now: number): void {
    const cutoff = now - RETAIN_MS;
    if (this.samples.length && this.samples[0].at < cutoff) {
      this.samples = this.samples.filter(sample => sample.at >= cutoff);
    }
  }
}
