import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  viewChild,
  type ElementRef,
} from '@angular/core'
import { BAHT_UI } from '@20baht/angular'
import type { BahtWorkflow, NestedData, Rule, WorkflowDefinition } from '@20baht/ui'
import { Api, describeError } from '@kammacron/kit'
import { firstValueFrom } from 'rxjs'

import { I18n, type Translate } from '../../core/i18n/i18n.service'
import { attemptWithNotice, type Notice } from '../../shared/attempt'

// the elements this component's template draws: they arrive with it (see src/elements.ts)
import '@20baht/ui/components/alert'
import '@20baht/ui/components/card'
import '@20baht/ui/components/workflow'

const AGENTS = ['claude', 'codex'] as const
type Agent = (typeof AGENTS)[number]
type Quota = { enabled: boolean; weekly_target: number }
/** One agent's row as the page holds it: the target in percent, as it is typed. */
type Row = { enabled: boolean; percent: number | null }
type Rows = Record<Agent, Row>

/** What a row starts from before anything is saved: off, and 70% when it is turned on. */
const DEFAULT_PERCENT = 70

const rowOf = (q: Quota | undefined): Row =>
  q
    ? { enabled: q.enabled, percent: Math.round(q.weekly_target * 100) }
    : { enabled: false, percent: DEFAULT_PERCENT }

const sameRow = (a: Row, b: Row) => a.enabled === b.enabled && a.percent === b.percent

/** 5 to 100: what the server takes as 0.05 to 1. */
const validPercent = (p: number | null): p is number => p !== null && p >= 5 && p <= 100

/** The one form's name: the key its rules and its data use. */
const PACE = 'Pace'

/**
 * A heading, the box and the percent, an agent each: one form, drawn as a workflow without its
 * chrome, since a form's rules live on a workflow (20baht NOTES, FORM-1..5). The percent can be
 * typed only while its box is ticked.
 */
const paceWorkflow = (t: Translate): WorkflowDefinition => ({
  workflow_id: 'usage-pace',
  forms: [
    {
      form_id: 'usage-pace',
      form_name: PACE,
      label: t('settings.pace.heading'),
      order: 1,
      fields: AGENTS.flatMap((agent, i) => [
        {
          order: i * 3 + 1,
          type: 'section' as const,
          key: `${agent}_heading`,
          label: t(`settings.pace.agents.${agent}`),
        },
        {
          order: i * 3 + 2,
          type: 'checkbox' as const,
          key: `${agent}_enabled`,
          label: t('settings.pace.limit'),
          width: '1/2' as const,
        },
        {
          order: i * 3 + 3,
          type: 'number' as const,
          key: `${agent}_percent`,
          label: t('settings.pace.percent'),
          width: '1/2' as const,
          min: 5,
          max: 100,
          step: 5,
        },
      ]),
    },
  ],
  rules: AGENTS.map((agent): Rule => {
    const percent = { form: PACE, field: `${agent}_percent` }
    return {
      id: `${agent}-percent`,
      when: { field: `${PACE}.${agent}_enabled`, op: 'eq', value: true },
      then: [{ action: 'enable', target: percent }],
      else: [{ action: 'disable', target: percent }],
    }
  }),
})

/** The rows as the form's fields hold them. */
const fieldsOf = (rows: Rows): Record<string, unknown> =>
  Object.fromEntries(
    AGENTS.flatMap((a): [string, unknown][] => [
      [`${a}_enabled`, rows[a].enabled],
      [`${a}_percent`, rows[a].percent],
    ]),
  )

/**
 * Settings → Worker: how much of each agent's weekly window kammacron may spend, paced by the
 * day. Off until the person ticks it; the server holds the runs (services/limits.ts).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BAHT_UI],
  selector: 'web-usage-pace',
  styles: `
    .notes {
      margin: 0 0 var(--baht-space-3);
      padding-inline-start: var(--baht-space-4);
      color: var(--baht-color-text-muted);
      font-size: var(--baht-text-sm);
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--baht-space-2);
      margin-top: var(--baht-space-3);
    }
  `,
  template: `
    @if (message(); as m) {
      <baht-alert
        [tone]="m.tone"
        [message]="m.text"
        dismissible
        (bahtDismiss)="message.set(null)"
      ></baht-alert>
    }
    <baht-card [heading]="t('settings.pace.heading')" [subtitle]="t('settings.pace.description')">
      <ul class="notes">
        <li>{{ t('settings.pace.notes.account') }}</li>
        <li>{{ t('settings.pace.notes.daily') }}</li>
        <li>{{ t('settings.pace.notes.claude') }}</li>
      </ul>
      <baht-workflow
        #pace
        chrome="none"
        [workflow]="workflow()"
        [value]="value()"
        [busy]="busy()"
        (bahtDataChange)="changed($event.data)"
      ></baht-workflow>
      <div class="row">
        <baht-button variant="primary" [disabled]="busy() || !dirty()" (click)="save()">{{
          t('settings.pace.save')
        }}</baht-button>
        @if (dirty()) {
          <baht-button variant="ghost" [disabled]="busy()" (click)="discard()">{{
            t('settings.pace.discard')
          }}</baht-button>
        }
      </div>
    </baht-card>
  `,
})
export class UsagePaceComponent {
  private readonly api = inject(Api).client.api
  protected readonly t = inject(I18n).t
  protected readonly busy = signal(false)
  protected readonly message = signal<Notice | null>(null)
  /** The rows as saved. */
  private readonly saved = signal<Rows>({ claude: rowOf(undefined), codex: rowOf(undefined) })
  /** The rows changed now, before they are saved; null: none changed. */
  private readonly draft = signal<Rows | null>(null)

  protected readonly rows = computed(() => this.draft() ?? this.saved())
  /** The agents whose row is not the saved one: only those are sent. */
  private readonly edited = computed(() =>
    AGENTS.filter((a) => !sameRow(this.rows()[a], this.saved()[a])),
  )
  protected readonly dirty = computed(() => this.edited().length > 0)

  protected readonly workflow = computed(() => paceWorkflow(this.t))
  /** The saved rows: a new value starts the run over, so what is typed is not fed back. */
  protected readonly value = computed(() => ({ [PACE]: fieldsOf(this.saved()) }))
  private readonly pace = viewChild<ElementRef<BahtWorkflow>>('pace')

  constructor() {
    void this.read()
  }

  private async read(): Promise<void> {
    try {
      const { quota } = await firstValueFrom(this.api.settings.get())
      this.saved.set({ claude: rowOf(quota.claude), codex: rowOf(quota.codex) })
    } catch (error) {
      this.message.set({ tone: 'danger', text: describeError(error) })
    }
  }

  protected changed(data: NestedData): void {
    const fields = data[PACE] ?? {}
    const row = (a: Agent): Row => {
      const percent = fields[`${a}_percent`]
      return {
        enabled: fields[`${a}_enabled`] === true,
        percent: typeof percent === 'number' ? percent : null,
      }
    }
    const rows = { claude: row('claude'), codex: row('codex') }
    if (AGENTS.every((a) => sameRow(rows[a], this.rows()[a]))) return
    this.draft.set(rows)
  }

  protected async save(): Promise<void> {
    if (!this.dirty()) return
    // a turned-on percent out of 5 to 100 shows its error and is not sent
    if (!this.pace()?.nativeElement.validate().valid) return
    const rows = this.rows()
    const quota = Object.fromEntries(
      this.edited().map((agent) => {
        const row = rows[agent]
        // turned off with a percent out of range: the saved one is kept for when it is on again
        const percent = validPercent(row.percent) ? row.percent : this.saved()[agent].percent
        return [agent, { enabled: row.enabled, weekly_target: (percent ?? DEFAULT_PERCENT) / 100 }]
      }),
    ) as Partial<Record<Agent, Quota>>
    await attemptWithNotice(this.busy, this.message, async () => {
      await firstValueFrom(this.api.settings.patch({ quota }))
      const saved = this.saved()
      this.saved.set({
        claude: quota.claude ? rowOf(quota.claude) : saved.claude,
        codex: quota.codex ? rowOf(quota.codex) : saved.codex,
      })
      this.draft.set(null)
      return this.t('settings.messages.saved')
    })
  }

  /** Back to the saved rows. */
  protected discard(): void {
    this.draft.set(null)
    this.message.set(null)
    // the value is still the saved one, so it would not start the run over: written back instead
    this.pace()?.nativeElement.setValue(PACE, fieldsOf(this.saved()))
  }
}
