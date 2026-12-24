import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core'
import { Router, RouterLink } from '@angular/router'
import { BAHT_UI } from '@20baht/angular'
import { liveSignal } from '@20baht/angular/live'
import type { AccordionItem, Crumb, TabItem } from '@20baht/ui'
import { Api, describeError } from '@kammacron/kit'
import { firstValueFrom } from 'rxjs'

import { runIllustration } from '../../shared/illustration/illustration.registry'
import { IllustrationComponent } from '../../shared/illustration/illustration.component'
import { I18n } from '../../core/i18n/i18n.service'
import { LiveService } from '../../services/live.service'
import { cost, duration, stamp } from '../../shared/format'
import { liveFailed } from '../../shared/live-state'
import { RUN_TONE, STEP_TONE } from '../../shared/tones'
import { mergeEvents, type RunEventRow } from './run-events'
import { RunTimelineComponent } from './run-timeline.component'
import { runStatusLabel } from './runs.component'

// the elements this component's template draws: they arrive with it (see src/elements.ts)
import '@20baht/ui/components/accordion'
import '@20baht/ui/components/alert'
import '@20baht/ui/components/breadcrumbs'
import '@20baht/ui/components/card'
import '@20baht/ui/components/code'
import '@20baht/ui/components/copy-button'
import '@20baht/ui/components/error-state'
import '@20baht/ui/components/markdown-view'
import '@20baht/ui/components/page-header'
import '@20baht/ui/components/skeleton'
import '@20baht/ui/components/tabs'

type StepStatus = 'running' | 'succeeded' | 'failed' | 'stopped' | 'skipped'

/** One run: what went wrong first, then the facts, Claude's summary and every event (live). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IllustrationComponent, BAHT_UI, RouterLink, RunTimelineComponent],
  selector: 'web-run',
  styles: `
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--baht-space-2);
      align-items: center;
    }
    .strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
      gap: var(--baht-space-3);
      padding: var(--baht-space-4);
      border: 1px solid var(--baht-color-border);
      border-radius: var(--baht-radius-lg);
      background: var(--baht-color-surface);
    }
    .strip dt {
      color: var(--baht-color-text-muted);
      font-size: var(--baht-text-sm);
    }
    .strip dd {
      margin: var(--baht-space-1) 0 0;
      font-size: var(--baht-text-lg);
      font-variant-numeric: tabular-nums;
    }
    .step {
      display: flex;
      flex-direction: column;
      gap: var(--baht-space-2);
      padding-block: var(--baht-space-3);
      border-bottom: 1px solid var(--baht-color-border);
    }
    .muted {
      color: var(--baht-color-text-muted);
    }
    .facts {
      display: grid;
      grid-template-columns: max-content minmax(0, 1fr);
      gap: var(--baht-space-2) var(--baht-space-4);
      margin: 0;
    }
    .facts > div {
      display: contents;
    }
    .facts dt {
      color: var(--baht-color-text-muted);
      font-size: var(--baht-text-sm);
    }
    .facts dd {
      display: flex;
      flex-wrap: wrap;
      gap: var(--baht-space-1);
      min-width: 0;
      margin: 0;
      overflow-wrap: anywhere;
    }
    .denied {
      display: flex;
      flex-direction: column;
      gap: var(--baht-space-2);
    }
    .command {
      display: flex;
      align-items: flex-start;
      gap: var(--baht-space-2);
    }
    .command baht-code {
      flex: 1;
      min-width: 0;
    }
  `,
  template: `
    <div class="app-page">
      @if (run().data; as r) {
        <baht-breadcrumbs [items]="crumbs()" (bahtNavigate)="go('/runs')"></baht-breadcrumbs>
        <baht-page-header [heading]="t('run.heading', { id: r.id })">
          <app-illustration data-slot="art" [art]="runIllustration(r.status)" />
          @if (r.status === 'running') {
            <baht-button variant="danger" [loading]="busy()" (click)="stop()">{{
              t('run.stop')
            }}</baht-button>
          }
        </baht-page-header>
        <div class="row">
          <baht-badge
            [tone]="tone[r.status] ?? 'neutral'"
            [label]="runStatusLabel(t, r.status)"
            [busy]="r.status === 'running'"
          ></baht-badge>
          @if (r.error_kind) {
            <baht-badge tone="danger" [label]="r.error_kind"></baht-badge>
          }
          @if (r.card_id !== null) {
            <!-- the board opens any card; Review shows only the ones waiting on a decision -->
            <a [routerLink]="['/board']" [queryParams]="{ card: r.card_id }">{{
              t('run.card', { id: r.card_id })
            }}</a>
          } @else if (r.schedule_id !== null) {
            <a
              [routerLink]="['/settings/projects', r.project_id]"
              [queryParams]="{ section: 'schedules' }"
              >{{ t('run.schedule', { agent: agentName(r.agent) }) }}</a
            >
          }
        </div>
        @if (error(); as message) {
          <baht-alert tone="danger" [message]="message"></baht-alert>
        }
        @if (r.error) {
          <baht-alert tone="danger" [heading]="t('run.error')" [message]="r.error"></baht-alert>
        }

        <dl class="strip">
          <div>
            <dt>{{ t('run.duration') }}</dt>
            <dd>{{ took() }}</dd>
          </div>
          <div>
            <dt>{{ t('run.turns') }}</dt>
            <dd>{{ r.num_turns ?? t('common.none') }}</dd>
          </div>
          <div>
            <dt>{{ t('run.cost') }}</dt>
            <dd>{{ cost(r.cost_usd) }}</dd>
          </div>
          <div>
            <dt>{{ t('run.steps') }}</dt>
            <dd>{{ stepsDone() }}</dd>
          </div>
          <div>
            <dt>{{ t('run.started') }}</dt>
            <dd>{{ stamp(r.started_at) }}</dd>
          </div>
        </dl>

        @if (denials().length > 0) {
          <baht-card [heading]="t('run.denied.heading')" [subtitle]="t('run.denied.subtitle')">
            <div class="denied">
              @for (d of denials(); track $index) {
                <div class="command">
                  <baht-code variant="block" [code]="d"></baht-code>
                  <baht-copy-button [text]="d" [label]="t('common.copy')"></baht-copy-button>
                </div>
              }
              <div class="row">
                <baht-button
                  variant="secondary"
                  icon="settings"
                  (click)="go('/settings/projects/' + r.project_id + '?section=permissions')"
                >
                  {{ t('run.denied.permissions') }}
                </baht-button>
              </div>
            </div>
          </baht-card>
        }

        <baht-tabs [tabs]="tabs()" [value]="tab()" (bahtChange)="picked.set($event.value)">
          <div data-tab="events">
            <web-run-timeline
              [events]="events()"
              [running]="r.status === 'running'"
              [earlier]="r.events_total > events().length"
              (loadEarlier)="loadEarlier()"
            ></web-run-timeline>
          </div>
          <div data-tab="steps">
            @for (s of r.steps; track s.id) {
              <div class="step">
                <div class="row">
                  <baht-badge
                    [tone]="stepTone[s.status] ?? 'neutral'"
                    [label]="stepLabel(s.status)"
                    [busy]="s.status === 'running'"
                  ></baht-badge>
                  <strong>{{ s.name }}</strong>
                  <span class="muted">{{
                    s.kind === 'claude'
                      ? t('run.claudeStep')
                      : s.kind === 'codex'
                        ? t('run.codexStep')
                        : t('run.runStep')
                  }}</span>
                  @if (s.exit_code !== null) {
                    <span class="muted">{{ t('run.exit', { code: s.exit_code }) }}</span>
                  }
                  @if (s.started_at) {
                    <span class="muted">{{ duration(s.started_at, s.ended_at) }}</span>
                  }
                </div>
                @if (s.command) {
                  <baht-code variant="block" [code]="s.command"></baht-code>
                }
                @if (s.output) {
                  <!-- the output's end matters most: 20 lines, kept at the end while it grows -->
                  <baht-code
                    variant="block"
                    [code]="s.output"
                    [maxLines]="20"
                    [follow]="true"
                  ></baht-code>
                }
              </div>
            } @empty {
              <p>{{ t('run.noSteps') }}</p>
            }
          </div>
          <div data-tab="summary">
            @if (r.summary) {
              <baht-markdown-view [source]="r.summary"></baht-markdown-view>
            } @else {
              <p>{{ t('run.noSummary') }}</p>
            }
          </div>
        </baht-tabs>

        <baht-accordion [items]="technical()">
          <dl class="facts" data-panel="technical">
            <div>
              <dt>{{ t('run.session') }}</dt>
              <dd><baht-code [code]="r.session_id ?? t('common.none')"></baht-code></dd>
            </div>
            <div>
              <dt>{{ t('run.log') }}</dt>
              <dd><baht-code [code]="r.log_path ?? t('common.none')"></baht-code></dd>
            </div>
          </dl>
        </baht-accordion>
      } @else if (failed()) {
        <baht-error-state
          [heading]="t('run.loadFailed')"
          [message]="t('run.heading', { id: id() })"
          [retryLabel]="t('common.retry')"
          (bahtRetry)="retry()"
        ></baht-error-state>
      } @else {
        <baht-skeleton variant="text"></baht-skeleton>
      }
    </div>
  `,
})
export class RunComponent {
  protected readonly runIllustration = runIllustration
  private readonly live = inject(LiveService).live
  private readonly api = inject(Api).client.api
  private readonly router = inject(Router)
  readonly id = input.required<string>()
  /** Bumped by Try again: the run is asked for anew. */
  private readonly attempt = signal(0)
  protected readonly run = liveSignal(() => {
    this.attempt()
    return this.live.subscribe('GET', '/api/runs/:id', { params: { id: this.id() }, query: {} })
  })
  /** No run yet, and the server answered with an error or the stream is down. */
  protected readonly failed = computed(() => liveFailed(this.run()))

  protected retry(): void {
    this.attempt.update((n) => n + 1)
  }
  /**
   * The run's events the page holds: the live answer's newest page, the ones that page has
   * moved past while the run went on, and earlier pages asked for. A new run starts empty.
   */
  protected readonly events = linkedSignal<
    { id: string; live: readonly RunEventRow[] },
    readonly RunEventRow[]
  >({
    source: () => ({ id: this.id(), live: this.run().data?.events ?? [] }),
    computation: (now, before) =>
      mergeEvents(before?.source.id === now.id ? before.value : [], now.live),
  })
  protected readonly t = inject(I18n).t
  protected agentName(agent: string): string {
    return agent === 'codex' ? this.t('run.agent.codex') : this.t('run.agent.claude')
  }
  protected readonly runStatusLabel = runStatusLabel
  protected readonly tone = RUN_TONE
  protected readonly cost = cost
  protected readonly stamp = stamp
  protected readonly busy = signal(false)
  protected readonly error = signal<string | null>(null)
  /** The tab picked by hand; until then the timeline when the run has events, else its steps. */
  protected readonly picked = signal<string | null>(null)
  protected readonly tab = computed(
    () => this.picked() ?? ((this.run().data?.events_total ?? 0) > 0 ? 'events' : 'steps'),
  )
  protected readonly duration = duration
  protected readonly stepTone = STEP_TONE
  protected readonly stepLabel = (status: StepStatus) => this.t(`status.step.${status}`)

  protected readonly stepsDone = computed(() => {
    const steps = this.run().data?.steps ?? []
    const done = steps.filter((s) => s.status === 'succeeded').length
    return steps.length ? `${String(done)} / ${String(steps.length)}` : this.t('common.none')
  })

  protected readonly crumbs = computed<Crumb[]>(() => [
    { label: this.t('run.runs') }, // no href: `baht-navigate`, so the router moves without a reload
    { label: this.t('run.heading', { id: this.id() }) },
  ])

  protected readonly took = computed(() => {
    const r = this.run().data
    return r ? duration(r.started_at, r.ended_at) : this.t('common.none')
  })

  protected readonly tabs = computed<TabItem[]>(() => {
    const r = this.run().data
    return [
      { key: 'events', label: this.t('run.tab.events'), badge: String(r?.events_total ?? 0) },
      { key: 'steps', label: this.t('run.tab.steps'), badge: String(r?.steps.length ?? 0) },
      { key: 'summary', label: this.t('run.tab.summary') },
    ]
  })

  protected readonly technical = computed<AccordionItem[]>(() => [
    { key: 'technical', title: this.t('run.technical') },
  ])

  protected readonly denials = computed(() =>
    (
      (this.run().data?.permission_denials as
        { tool_name?: string; tool_input?: { command?: string } }[] | null) ?? []
    ).map((d) => d.tool_input?.command ?? d.tool_name ?? JSON.stringify(d)),
  )

  protected go(url: string | undefined): void {
    if (url) void this.router.navigateByUrl(url)
  }

  /** The page of events before the oldest held; asked once at a time. */
  private loading = false
  protected async loadEarlier(): Promise<void> {
    const oldest = this.events()[0]?.seq
    if (this.loading || oldest === undefined) return
    this.loading = true
    const id = this.id()
    try {
      const page = await firstValueFrom(this.api.runs({ id }).get({ query: { before: oldest } }))
      // a page for a run the person has left is dropped
      if (this.id() === id) this.events.update((held) => mergeEvents(page.events, held))
    } catch (error) {
      this.error.set(describeError(error))
    } finally {
      this.loading = false
    }
  }

  protected async stop(): Promise<void> {
    this.busy.set(true)
    try {
      await firstValueFrom(this.api.runs({ id: this.id() }).stop.post())
    } catch (error) {
      this.error.set(describeError(error))
    } finally {
      this.busy.set(false)
    }
  }
}
