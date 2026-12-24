import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core'
import { Router } from '@angular/router'
import { BAHT_UI } from '@20baht/angular'
import { liveSignal } from '@20baht/angular/live'
import type { ColumnMap } from '@20baht/ui'

import { workerIllustration } from '../../shared/illustration/illustration.registry'
import { IllustratedCardComponent } from '../../shared/illustration/illustrated-card.component'
import { I18n, type Translate } from '../../core/i18n/i18n.service'
import { status } from '../../core/i18n/en/status'
import { LiveService } from '../../services/live.service'
import { trimmed } from '../../shared/form-data'
import { cost, duration, stamp } from '../../shared/format'
import { liveFailed } from '../../shared/live-state'
import { runLabel } from '../../shared/schedule'
import { RUN_TONE } from '../../shared/tones'

// the elements this component's template draws: they arrive with it (see src/elements.ts)
import '@20baht/ui/components/error-state'
import '@20baht/ui/components/filter'
import '@20baht/ui/components/page-header'
import '@20baht/ui/components/search'
import '@20baht/ui/components/section-header'
import '@20baht/ui/components/table'

const PAGE_SIZE = 50

/** A run status the catalog names (`status.run.*`). */
const isRunStatus = (value: unknown): value is keyof typeof status.run =>
  typeof value === 'string' && Object.hasOwn(status.run, value)

/** A run status in the locale's words; one the catalog lacks shows as it is. */
export const runStatusLabel = (t: Translate, value: unknown): string =>
  isRunStatus(value) ? t(`status.run.${value}`) : String(value)

const runColumns = (t: Translate): ColumnMap => ({
  id: { label: t('runs.column.id'), numeric: true, sortable: true },
  card: t('runs.column.card'),
  status: {
    label: t('runs.column.status'),
    cell: 'badge',
    tone: RUN_TONE,
    labels: (value) => runStatusLabel(t, value),
    busy: { running: true },
  },
  started: { label: t('runs.column.started'), sortable: true },
  took: t('runs.column.took'),
  turns: { label: t('runs.column.turns'), align: 'end', sortable: true },
  cost: { label: t('runs.column.cost'), align: 'end', sortable: true },
})

const STATUSES: (keyof typeof status.run)[] = [
  'running',
  'succeeded',
  'review',
  'failed',
  'stopped',
  'stale',
]

/** The columns the server sorts by, as the address may name them (`?sort=started:desc`). */
const SORTABLE = ['id', 'started', 'turns', 'cost']

type Condition = { field: string; op: 'eq'; value: string }
type Query = {
  term?: string | undefined
  sort?: { key: string; dir: 'asc' | 'desc' } | undefined
  filter?: { match: 'all'; conditions: Condition[] } | undefined
  page: number
  pageSize: number
}

/**
 * Every run, live: one search box, a status and a project filter, sorted and paged on the
 * server (@20baht/table-query). What is searched for lives in the address (`?q=`, `status`,
 * `project`, `sort`, `page`), so coming back from a run finds the same page of the same list.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BAHT_UI, IllustratedCardComponent],
  styles: `
    .tools {
      display: flex;
      flex-wrap: wrap;
      gap: var(--baht-space-3);
      align-items: center;
    }
    .tools baht-search {
      flex: 1 1 18rem;
    }
    .muted {
      color: var(--baht-color-text-muted);
      font-size: var(--baht-text-sm);
    }
  `,
  selector: 'web-runs',
  template: `
    <div class="app-page">
      <baht-page-header
        [heading]="t('runs.heading')"
        [description]="t('runs.description')"
      ></baht-page-header>
      @if (worker().data; as worker) {
        <app-illustrated-card [art]="workerIllustration(worker)">
          <baht-section-header
            [heading]="t('identity.worker')"
            [description]="t('identity.philosophy')"
          />
          <baht-badge
            [tone]="worker.paused ? 'warning' : worker.running.length > 0 ? 'info' : 'neutral'"
            [busy]="!worker.paused && worker.running.length > 0"
            [label]="
              worker.paused
                ? t('statusBar.paused')
                : worker.running.length > 0
                  ? t('board.claudeWorking')
                  : t('statusBar.idle')
            "
          />
        </app-illustrated-card>
      }
      <div class="tools">
        <baht-search
          [placeholder]="t('runs.searchPlaceholder')"
          [label]="t('runs.searchLabel')"
          [value]="q() ?? ''"
          (bahtSearch)="search($event.value)"
        ></baht-search>
        <span class="muted">{{ t('runs.status') }}</span>
        <baht-filter
          [label]="t('runs.status')"
          [options]="statusOptions()"
          [selected]="statusPicked()"
          (bahtChange)="setStatus($event.selected)"
        ></baht-filter>
        @if (projectOptions().length > 1) {
          <span class="muted">{{ t('runs.project') }}</span>
          <baht-filter
            [label]="t('runs.project')"
            [options]="projectOptions()"
            [selected]="projectPicked()"
            (bahtChange)="setProject($event.selected)"
          ></baht-filter>
        }
      </div>
      @if (failed()) {
        <baht-error-state
          [heading]="t('runs.loadError')"
          [message]="t('common.loadErrorHint')"
          [retryLabel]="t('common.retry')"
          (bahtRetry)="retry()"
        ></baht-error-state>
      } @else {
        <baht-table
          [showIndex]="false"
          [columns]="columns()"
          [items]="rows()"
          [total]="total()"
          [page]="query().page"
          [totalPages]="pages()"
          [loading]="!runs().data"
          sortable
          [sort]="sorted()"
          clickable
          [emptyMessage]="t('runs.empty')"
          (bahtRowClick)="open($event.id)"
          (bahtSortChange)="sortBy($event)"
          (bahtPageChange)="go($event.page)"
        ></baht-table>
      }
    </div>
  `,
})
export class RunsComponent {
  protected readonly workerIllustration = workerIllustration
  private readonly live = inject(LiveService).live
  private readonly router = inject(Router)
  protected readonly t = inject(I18n).t
  protected readonly columns = computed(() => runColumns(this.t))
  /** The raw status is the filter's value, sent to the server; the label is the locale's. */
  protected readonly statusOptions = computed(() =>
    STATUSES.map((key) => ({ key, label: this.t(`status.run.${key}`) })),
  )
  /** The address: the term, one status, one project, `key:asc|desc`, the page. */
  readonly q = input<string>()
  readonly status = input<string>()
  readonly project = input<string>()
  readonly sort = input<string>()
  readonly page = input<string>()

  /** One of each at a time: the filter's conditions must all hold. */
  protected readonly statusPicked = computed(() => {
    const status = this.status()
    return status && isRunStatus(status) ? [status] : []
  })
  protected readonly projectPicked = computed(() => {
    const project = this.project()
    return project ? [project] : []
  })
  /** The sort the address names; one it should not name (typed by hand) is no sort. */
  protected readonly sorted = computed<{ key: string; direction: 'asc' | 'desc' } | null>(() => {
    const [key, direction] = (this.sort() ?? '').split(':')
    return key && SORTABLE.includes(key) && (direction === 'asc' || direction === 'desc')
      ? { key, direction }
      : null
  })
  /** What the server is asked for: the address, read. */
  protected readonly query = computed<Query>(() => {
    const conditions: Condition[] = [
      ...this.statusPicked().map((value) => ({ field: 'status', op: 'eq' as const, value })),
      ...this.projectPicked().map((value) => ({ field: 'project', op: 'eq' as const, value })),
    ]
    const sort = this.sorted()
    const page = Number(this.page())
    return {
      term: trimmed(this.q()) || undefined,
      sort: sort ? { key: sort.key, dir: sort.direction } : undefined,
      filter: conditions.length ? { match: 'all', conditions } : undefined,
      page: Number.isInteger(page) && page > 0 ? page : 1,
      pageSize: PAGE_SIZE,
    }
  })

  private readonly projects = liveSignal(() =>
    this.live.subscribe('GET', '/api/projects', { query: {} }),
  )
  protected readonly projectOptions = computed(() =>
    (this.projects().data ?? []).map((p) => ({ key: String(p.id), label: p.name })),
  )

  protected readonly worker = liveSignal(() => this.live.subscribe('GET', '/api/status'))

  /** Bumped by Try again: the runs are asked for anew. */
  private readonly attempt = signal(0)
  protected readonly runs = liveSignal(() => {
    this.attempt()
    return this.live.subscribe('POST', '/api/runs/search', { body: this.query() })
  })
  /** No runs yet, and the server answered with an error or the stream is down. */
  protected readonly failed = computed(() => liveFailed(this.runs()))

  protected retry(): void {
    this.attempt.update((n) => n + 1)
  }
  protected readonly total = computed(() => this.runs().data?.total ?? 0)
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / PAGE_SIZE)))
  protected readonly rows = computed(() =>
    (this.runs().data?.rows ?? []).map((r) => ({
      id: r.id,
      card: runLabel(r),
      status: r.status,
      started: stamp(r.started_at),
      took: duration(r.started_at, r.ended_at),
      turns: String(r.num_turns ?? this.t('common.none')),
      cost: cost(r.cost_usd),
    })),
  )

  /**
   * Writes to the address: null takes a key out. In place of the entry before it, so Back leaves
   * the list rather than stepping through every letter searched for. Anything but another page
   * starts at the first one.
   */
  private show(change: Record<string, string | number | null>): void {
    void this.router.navigate([], {
      queryParams: { page: null, ...change },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    })
  }

  protected search(term: string): void {
    this.show({ q: term.trim() || null })
  }

  protected setStatus(selected: string[]): void {
    this.show({ status: selected.at(-1) ?? null })
  }

  protected setProject(selected: string[]): void {
    this.show({ project: selected.at(-1) ?? null })
  }

  protected sortBy(event: { key?: string; direction?: 'asc' | 'desc' | null }): void {
    const { key, direction } = event
    this.show({ sort: key && direction ? `${key}:${direction}` : null })
  }

  protected go(page: number): void {
    this.show({ page: page > 1 ? page : null })
  }

  protected open(id: number | undefined): void {
    if (id !== undefined) void this.router.navigate(['/runs', id])
  }
}
