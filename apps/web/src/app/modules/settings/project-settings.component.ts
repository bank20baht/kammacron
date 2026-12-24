import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core'
import { Router } from '@angular/router'
import { BAHT_UI } from '@20baht/angular'
import { dialog } from '@20baht/ui/overlay'
import type { BahtTabs, Crumb, TabItem } from '@20baht/ui'
import { Api, describeError } from '@kammacron/kit'
import { firstValueFrom } from 'rxjs'

import { IllustrationComponent } from '../../shared/illustration/illustration.component'
import type { HasDraft } from '../../core/draft.guard'
import { I18n } from '../../core/i18n/i18n.service'
import { ago } from '../../shared/format'
import { projectForm } from '../../shared/forms'
import { attemptWithNotice, type Notice } from '../../shared/attempt'
import { draftQuestion, typedIn } from '../../shared/draft'
import { countOf, filled, trimmed, type FormOf } from '../../shared/form-data'
import { lastValue } from '../../shared/resource-state'
import { CronJobsComponent } from '../cron/cron-jobs.component'
import { PlaybookEditorComponent } from './playbook-editor.component'

// the elements this component's template draws: they arrive with it (see src/elements.ts)
import '@20baht/ui/components/alert'
import '@20baht/ui/components/breadcrumbs'
import '@20baht/ui/components/card'
import '@20baht/ui/components/error-state'
import '@20baht/ui/components/form'
import '@20baht/ui/components/page-header'
import '@20baht/ui/components/save-bar'
import '@20baht/ui/components/skeleton'
import '@20baht/ui/components/tabs'

type Check = {
  ok: boolean
  checks: { name: string; ok: boolean; detail: string }[]
}

type Project = { id: number; repo_path: string | null; model: string | null }

/** The project as its form holds it: an empty box, not null, where nothing is set. */
const formValue = <P extends Project>(p: P) => ({
  ...p,
  repo_path: p.repo_path ?? '',
  model: p.model ?? '',
})

const SECTIONS = ['general', 'playbook', 'worker', 'permissions', 'schedules', 'advanced'] as const

/** One project's settings, its playbook, the directory check, Run now, and its schedules. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IllustrationComponent, BAHT_UI, PlaybookEditorComponent, CronJobsComponent],
  selector: 'web-project-settings',
  styles: `
    .row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--baht-space-2);
      margin-block: var(--baht-space-2);
    }
    .checks {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--baht-space-2);
      margin-block: var(--baht-space-3);
    }
    .muted {
      color: var(--baht-color-text-muted);
    }
    .grow {
      flex: 1;
    }
  `,
  templateUrl: './project-settings.component.html',
})
export class ProjectSettingsComponent implements HasDraft {
  private readonly api = inject(Api).client.api
  readonly id = input.required<string>()
  /** `?section=permissions` opens that section (the run page links there). */
  readonly section = input<string>()
  private readonly router = inject(Router)
  protected readonly t = inject(I18n).t
  protected readonly sections = computed<TabItem[]>(() =>
    SECTIONS.map((key) => ({ key, label: this.t(`project.sections.${key}`) })),
  )
  protected readonly picked = signal<string | null>(null)
  protected readonly current = computed(() => this.picked() ?? this.section() ?? 'general')
  protected readonly dirty = signal(false)
  /** The playbook editor, there only while its tab is open: it keeps its own draft. */
  private readonly editor = viewChild(PlaybookEditorComponent)
  private readonly askToDiscard = draftQuestion(this.t)
  protected readonly crumbs = computed<Crumb[]>(() => [
    { label: this.t('nav.settings') },
    { label: this.shown()?.name ?? '…' },
  ])

  protected readonly project = resource({
    params: () => this.id(),
    loader: ({ params }) => firstValueFrom(this.api.projects({ id: params }).get()),
  })
  /**
   * The project the page draws: the last one read. A reload that fails (after a save, a resume)
   * leaves the page and what is typed into it; only a project that never loaded is an error page.
   */
  protected readonly shown = lastValue(this.project, this.id)
  protected readonly check = signal<Check | null>(null)
  protected readonly message = signal<Notice | null>(null)
  protected readonly busy = signal(false)
  protected readonly ago = ago
  protected readonly projectForm = computed(() => projectForm(this.t))
  /**
   * What the form starts from. Not the project as it is read each time: a `<baht-form>` given a
   * new value takes what it holds as clean, so a reload that lands on a form with unsaved edits
   * (the playbook saved, the project resumed) would hide the save bar and let the page be left
   * with the edits lost. The reloaded project waits here until the form is saved or discarded.
   */
  protected readonly value = signal<Record<string, unknown>>({})
  private given: Project | null = null

  constructor() {
    effect(() => {
      const p = this.shown()
      if (!p || p === this.given) return
      // another project's page (the route kept the component): never the last one's draft
      const same = this.given?.id === p.id
      if (same && this.dirty()) return
      this.given = p
      untracked(() => {
        if (!same) {
          this.form()?.element.reset()
          this.dirty.set(false)
        }
        this.value.set(formValue(p))
      })
    })
  }

  private async act(work: () => Promise<unknown>, done: string): Promise<void> {
    await attemptWithNotice(this.busy, this.message, async () => {
      await work()
      return done
    })
  }

  protected due(at: string | Date): boolean {
    return new Date(at).getTime() <= Date.now()
  }

  /** The draft guard's question: a draft (the project's or the playbook's) asks first. */
  canLeave(): boolean | Promise<boolean> {
    const typed = typedIn(this.form())
    return typed || this.dirty() || this.editor()?.dirty() ? this.askToDiscard() : true
  }

  /**
   * Another section. The project's form stays in the page across its sections, but the playbook
   * editor goes with its tab, so a playbook draft asks first; staying puts the tab back.
   */
  protected async pick(value: string, tabs: BahtTabs): Promise<void> {
    if (value === this.current()) return
    if (this.current() === 'playbook' && this.editor()?.dirty() && !(await this.askToDiscard())) {
      tabs.value = this.current()
      return
    }
    this.picked.set(value)
  }

  protected go(url: string): void {
    void this.router.navigateByUrl(url)
  }

  /** The project's form, there once the project is read. */
  private readonly form = viewChild<FormOf<typeof projectForm>>('pf')

  /** The edits go; the form shows the project as it was last read (a reload held back included). */
  protected discard(form: FormOf<typeof projectForm>): void {
    // `reset()` empties the form: the value is handed over again after it, as a new object
    form.element.reset()
    const p = this.shown()
    if (p) {
      this.given = p
      this.value.set(formValue(p))
    }
    this.dirty.set(false)
    // what a refused save said was about the edits that are gone now
    this.message.set(null)
  }

  protected save(form: FormOf<typeof projectForm>): Promise<void> {
    if (!form.validate().valid) return Promise.resolve()
    const d = form.getData()
    return this.act(async () => {
      await firstValueFrom(
        this.api.projects({ id: this.id() }).patch({
          name: trimmed(d.name),
          repo_path: filled(d.repo_path),
          worker_enabled: d.worker_enabled,
          mode: d.mode === 'watch' ? 'watch' : 'autopilot',
          interval_minutes: countOf(d.interval_minutes, 30),
          max_cards_per_run: countOf(d.max_cards_per_run, 3),
          max_turns: countOf(d.max_turns, 60),
          model: filled(d.model),
          allowed_bash: d.allowed_bash,
          web_tools: d.web_tools,
          enabled_mcp_servers: d.enabled_mcp_servers,
          extra_prompt: d.extra_prompt ?? '',
        }),
      )
      form.element.markClean()
      this.dirty.set(false)
      this.project.reload()
      if (filled(d.repo_path)) await this.runCheck()
    }, this.t('project.messages.saved'))
  }

  protected async runCheck(): Promise<void> {
    try {
      this.check.set(
        await firstValueFrom(this.api.projects({ id: this.id() })['check-repo'].post()),
      )
    } catch (error) {
      this.message.set({ tone: 'danger', text: describeError(error) })
    }
  }

  protected runNow(): Promise<void> {
    return this.act(
      () => firstValueFrom(this.api.projects({ id: this.id() })['run-now'].post()),
      this.t('project.messages.queued'),
    )
  }

  protected resume(): Promise<void> {
    return this.act(async () => {
      await firstValueFrom(this.api.projects({ id: this.id() }).resume.post())
      this.project.reload()
    }, this.t('project.messages.resumed'))
  }

  /** A person's to do: they type its name, then it goes with everything in it. */
  protected async remove(p: { id: number; name: string; slug: string }): Promise<void> {
    const typed = await dialog.prompt(this.t('project.danger.prompt', { name: p.name }), {
      tone: 'danger',
      title: this.t('project.danger.heading'),
      confirmText: this.t('project.danger.remove'),
      placeholder: p.name,
    })
    if (typed === null || (typed.trim() !== p.name && typed.trim() !== p.slug)) return
    this.busy.set(true)
    try {
      await firstValueFrom(
        this.api.projects({ id: String(p.id) }).delete({}, { query: { confirm: typed.trim() } }),
      )
      void this.router.navigate(['/settings'])
    } catch (error) {
      this.message.set({ tone: 'danger', text: describeError(error) })
    } finally {
      this.busy.set(false)
    }
  }
}
