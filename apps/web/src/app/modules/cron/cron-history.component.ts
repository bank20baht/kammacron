import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core'
import { BAHT_UI } from '@20baht/angular'
import { liveSignal } from '@20baht/angular/live'

import { I18n } from '../../core/i18n/i18n.service'
import { LiveService } from '../../services/live.service'
import { ago } from '../../shared/format'
import { liveFailed } from '../../shared/live-state'
import { durationText, historyStats, sparkline, type JobRun } from '../../shared/job-history'

// the elements this component's template draws: they arrive with it (see src/elements.ts)
import '@20baht/ui/components/error-state'
import '@20baht/ui/components/modal'
import '@20baht/ui/components/skeleton'

const TONES = {
  running: 'info',
  succeeded: 'success',
  failed: 'danger',
  timed_out: 'danger',
  stopped: 'neutral',
  skipped: 'neutral',
  stale: 'neutral',
} as const

/**
 * What a command or URL job did lately, in a modal: how often it passed, how long it takes (a line
 * of its last times, oldest first), and each time with what it printed. Live: a time going now
 * ends in sight.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BAHT_UI],
  selector: 'web-cron-history',
  styles: `
    .summary {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--baht-space-3);
      margin-bottom: var(--baht-space-3);
    }
    .muted {
      color: var(--baht-color-text-muted);
      font-size: var(--baht-text-sm);
    }
    .chart {
      display: block;
      width: 100%;
      height: 3rem;
      margin-bottom: var(--baht-space-3);
      color: var(--baht-color-primary);
    }
    .chart polyline {
      fill: none;
      stroke: currentColor;
      stroke-width: 1.5;
      vector-effect: non-scaling-stroke;
    }
    .chart circle {
      fill: var(--baht-color-danger);
    }
    ol {
      display: flex;
      flex-direction: column;
      gap: var(--baht-space-2);
      max-height: 55vh;
      margin: 0;
      padding: 0;
      overflow-y: auto;
      list-style: none;
    }
    .time {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--baht-space-2);
    }
    .took {
      font-variant-numeric: tabular-nums;
    }
    pre {
      max-height: 12rem;
      margin: var(--baht-space-1) 0 0;
      padding: var(--baht-space-2);
      overflow: auto;
      border-radius: var(--baht-radius-sm);
      background: var(--baht-color-surface-sunken);
      font-size: var(--baht-text-sm);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
  `,
  template: `
    <baht-modal
      size="lg"
      [heading]="t('cron.history.heading', { name: name() })"
      [open]="true"
      (bahtClose)="closed.emit()"
    >
      @if (failed()) {
        <baht-error-state
          [heading]="t('cron.history.loadError')"
          [message]="t('cron.loadErrorHint')"
        ></baht-error-state>
      } @else if (runs().data === undefined) {
        <baht-skeleton variant="text"></baht-skeleton>
      } @else if (rows().length === 0) {
        <p class="muted">{{ t('cron.history.empty') }}</p>
      } @else {
        @if (stats(); as s) {
          <div class="summary">
            <strong>{{
              t('cron.history.summary', { passed: s.passed, total: s.total, rate: s.rate })
            }}</strong>
            <span class="muted">{{
              t('cron.history.typical', { duration: duration(s.median) })
            }}</span>
            <span class="muted">{{
              t('cron.history.slowest', { duration: duration(s.max) })
            }}</span>
          </div>
          @if (line(); as l) {
            <svg
              class="chart"
              viewBox="0 0 100 30"
              preserveAspectRatio="none"
              role="img"
              [attr.aria-label]="
                t('cron.history.chart', {
                  count: l.count,
                  min: duration(s.min),
                  max: duration(s.max),
                })
              "
            >
              <polyline [attr.points]="l.points" />
              @for (dot of l.failed; track dot.x) {
                <circle [attr.cx]="dot.x" [attr.cy]="dot.y" r="1" />
              }
            </svg>
          }
        }
        <ol>
          @for (r of rows(); track r.id) {
            <li>
              <div class="time">
                <baht-badge [tone]="tones[r.status]" [label]="statusLabel(r.status)"></baht-badge>
                <span>{{ ago(r.started_at) }}</span>
                @if (r.duration_ms !== null) {
                  <span class="took muted">{{ duration(r.duration_ms) }}</span>
                }
                @if (r.attempts > 1) {
                  <span class="muted">{{ t('cron.history.attempts', { count: r.attempts }) }}</span>
                }
              </div>
              @if (r.output) {
                <pre>{{ r.output }}</pre>
              } @else if (r.status !== 'running' && r.status !== 'skipped') {
                <span class="muted">{{ t('cron.history.noOutput') }}</span>
              }
            </li>
          }
        </ol>
      }
    </baht-modal>
  `,
})
export class CronHistoryComponent {
  private readonly live = inject(LiveService).live
  protected readonly t = inject(I18n).t
  readonly scheduleId = input.required<number>()
  readonly name = input('')
  readonly closed = output()

  protected readonly runs = liveSignal(() =>
    this.live.subscribe('GET', '/api/schedules/:id/runs', {
      params: { id: String(this.scheduleId()) },
      query: { limit: '100' },
    }),
  )
  protected readonly failed = computed(() => liveFailed(this.runs()))
  protected readonly rows = computed((): JobRun[] => this.runs().data ?? [])
  protected readonly stats = computed(() => historyStats(this.rows()))
  protected readonly line = computed(() => sparkline(this.rows()))
  protected readonly tones = TONES
  protected readonly ago = ago
  protected readonly duration = durationText

  protected statusLabel(status: JobRun['status']): string {
    return this.t(`cron.history.status.${status}`)
  }
}
