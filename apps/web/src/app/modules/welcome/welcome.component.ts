import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core'
import { Router } from '@angular/router'
import { BAHT_UI } from '@20baht/angular'
import { Api, describeError } from '@kammacron/kit'
import { firstValueFrom } from 'rxjs'

import { I18n } from '../../core/i18n/i18n.service'
import { valueOf } from '../../shared/resource-state'
import { BAHT_STICKERS } from '../../shared/stickers'
import { ProjectWizardComponent } from '../settings/project-wizard.component'

// the elements this component's template draws: they arrive with it (see src/elements.ts)
import '@20baht/ui/components/card'
import '@20baht/ui/components/error-state'
import '@20baht/ui/components/page-header'
import '@20baht/ui/components/skeleton'

/** First start: the tools on the PATH, and a first project. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BAHT_UI, BAHT_STICKERS, ProjectWizardComponent],
  selector: 'web-welcome',
  styles: `
    /* a first start: each step's card carries a small sticker in its corner, a beat apart */
    baht-sticker {
      width: 4rem;
    }
    .stack {
      display: flex;
      flex-direction: column;
      gap: var(--baht-space-3);
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--baht-space-2);
    }
    .muted {
      margin: 0;
      color: var(--baht-color-text-muted);
      font-size: var(--baht-text-sm);
    }
    .app-logo {
      display: block;
      width: 100%;
      height: auto;
    }
  `,
  template: `
    <div class="app-page">
      <baht-page-header
        size="lg"
        [eyebrow]="t('identity.philosophy')"
        [heading]="t('welcome.heading')"
        [description]="t('welcome.description')"
      >
        <img
          data-slot="art"
          class="app-logo"
          src="/brand/app-icon.webp?v=glow-3"
          width="768"
          height="512"
          alt=""
          decoding="async"
        />
      </baht-page-header>
      <div class="stack">
        <baht-card [heading]="t('welcome.tools.heading')" [subtitle]="t('welcome.tools.subtitle')">
          <baht-sticker
            data-slot="actions"
            name="terminal"
            aria-hidden="true"
            [playOnce]="true"
            [enter]="0.2"
            [replayOnHover]="true"
          ></baht-sticker>
          @if (system.error(); as e) {
            <baht-error-state
              [heading]="t('welcome.tools.loadError')"
              [message]="describeError(e)"
              [retryLabel]="t('common.retry')"
              (bahtRetry)="system.reload()"
            ></baht-error-state>
          } @else if (tools(); as found) {
            <div class="row">
              @for (tool of found; track tool.name) {
                <baht-badge
                  [tone]="tool.path ? 'success' : 'neutral'"
                  [label]="tool.name + ' ' + versionOf(tool.version)"
                ></baht-badge>
              }
            </div>
          } @else {
            <baht-skeleton variant="text"></baht-skeleton>
          }
        </baht-card>
        <baht-card
          [heading]="t('welcome.project.heading')"
          [subtitle]="t('welcome.project.subtitle')"
        >
          <baht-sticker
            data-slot="actions"
            name="kanban"
            aria-hidden="true"
            [playOnce]="true"
            [enter]="0.35"
            [offset]="7"
            [replayOnHover]="true"
          ></baht-sticker>
          @if (projects.error(); as e) {
            <baht-error-state
              [heading]="t('welcome.project.loadError')"
              [message]="describeError(e)"
              [retryLabel]="t('common.retry')"
              (bahtRetry)="projects.reload()"
            ></baht-error-state>
          } @else if (hasRepo() === null) {
            <baht-skeleton variant="text"></baht-skeleton>
          } @else {
            <div class="row">
              <baht-badge
                [tone]="hasRepo() ? 'success' : 'warning'"
                [label]="hasRepo() ? t('welcome.project.linked') : t('welcome.project.noneYet')"
              ></baht-badge>
              @if (hasRepo()) {
                <baht-button variant="secondary" (click)="go('/settings')">{{
                  t('welcome.project.edit')
                }}</baht-button>
              } @else {
                <baht-button variant="primary" icon="plus" (click)="adding.set(true)">{{
                  t('welcome.project.add')
                }}</baht-button>
              }
            </div>
          }
        </baht-card>
        <div class="row">
          <baht-button variant="primary" (click)="go('/board')">{{
            t('welcome.goBoard')
          }}</baht-button>
        </div>
      </div>
      <web-project-wizard [open]="adding()" (closed)="adding.set(false)"></web-project-wizard>
    </div>
  `,
})
export class WelcomeComponent {
  private readonly api = inject(Api).client.api
  private readonly router = inject(Router)
  protected readonly system = resource({ loader: () => firstValueFrom(this.api.system.get()) })
  protected readonly projects = resource({
    loader: () => firstValueFrom(this.api.projects.get({ query: {} })),
  })
  protected readonly t = inject(I18n).t
  protected readonly describeError = describeError
  /** The tools found; undefined while they are read and when the read failed (`error()` says). */
  protected readonly tools = computed(() => valueOf(this.system)?.tools)
  /** `git version 2.39.5` → `2.39.5`. */
  protected readonly versionOf = (line: string | null) =>
    /\d+(\.\d+)+/.exec(line ?? '')?.[0] ?? this.t('welcome.tools.notFound')
  /** A project has a directory; null until the projects are read: "none yet" is not said of a list not seen. */
  protected readonly hasRepo = computed(
    () => valueOf(this.projects)?.some((p) => p.repo_path !== null) ?? null,
  )

  /** The new-project wizard is open. */
  protected readonly adding = signal(false)

  protected go(url: string): void {
    void this.router.navigateByUrl(url)
  }
}
