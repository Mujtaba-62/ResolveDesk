import { Injectable } from '@nestjs/common';

/** Injectable clock so SLA and escalation logic can be tested deterministically. */
@Injectable()
export class Clock {
  private offsetMs = 0;
  private fixed: Date | null = null;
  now(): Date {
    if (this.fixed) return new Date(this.fixed.getTime());
    return new Date(Date.now() + this.offsetMs);
  }
  /** Test helpers. */
  set(date: Date | null) { this.fixed = date; }
  advance(ms: number) { if (this.fixed) this.fixed = new Date(this.fixed.getTime() + ms); else this.offsetMs += ms; }
}
