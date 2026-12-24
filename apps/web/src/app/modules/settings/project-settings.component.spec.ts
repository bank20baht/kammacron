import '@20baht/ui/components/form'

import { TestBed, type ComponentFixture } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { BAHT_UI } from '@20baht/angular'
import type { BahtForm } from '@20baht/ui'
import { Api } from '@kammacron/kit'
import { of, throwError } from 'rxjs'

import { ProjectSettingsComponent } from './project-settings.component'

const project = (over: Record<string, unknown> = {}) => ({
  id: 3,
  name: 'Shop',
  slug: 'shop',
  repo_path: '/srv/shop',
  model: null,
  worker_enabled: true,
  mode: 'autopilot',
  interval_minutes: 30,
  max_cards_per_run: 3,
  max_turns: 60,
  allowed_bash: [],
  web_tools: false,
  enabled_mcp_servers: [],
  extra_prompt: '',
  paused_reason: null,
  playbooks: [],
  ...over,
})

type Page = {
  dirty(): boolean
  value(): Record<string, unknown>
  shown(): { name: string } | undefined
  project: { reload(): boolean; error(): unknown }
  discard(form: unknown): void
  canLeave(): boolean | Promise<boolean>
}

/** The page with only its form drawn: what the form is handed, not the page around it. */
const open = async () => {
  const server = { now: project(), fails: false }
  const api = {
    projects: () => ({
      get: () => (server.fails ? throwError(() => ({ status: 0 })) : of(server.now)),
    }),
  }
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { client: { api } } }],
  })
  TestBed.overrideComponent(ProjectSettingsComponent, {
    set: {
      imports: [BAHT_UI],
      template: `@if (shown()) {
        <baht-form
          #pf="bahtForm"
          [form]="projectForm()"
          [value]="value()"
          (bahtDirtyChange)="dirty.set($event.dirty)"
        ></baht-form>
        <button class="discard" (click)="discard(pf)">discard</button>
      }`,
    },
  })
  const fixture: ComponentFixture<ProjectSettingsComponent> =
    TestBed.createComponent(ProjectSettingsComponent)
  fixture.componentRef.setInput('id', '3')
  const root = fixture.nativeElement as HTMLElement
  const settle = async () => {
    for (let pass = 0; pass < 4; pass++) {
      fixture.detectChanges()
      await fixture.whenStable()
      await root.querySelector<BahtForm>('baht-form')?.updateComplete
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  await settle()
  const form = () => {
    const el = root.querySelector<BahtForm>('baht-form')
    if (!el) throw new Error('no form')
    return el
  }
  const page = fixture.componentInstance as unknown as Page
  /** Another save on the page (the playbook, Resume) reads the project again. */
  const reload = async (next: Record<string, unknown>) => {
    server.now = project(next)
    page.project.reload()
    await settle()
  }
  return { fixture, root, page, form, settle, reload, server }
}

describe('project settings: the form and a project read again', () => {
  it('takes a reloaded project at once while nothing is being edited', async () => {
    const { fixture, form, reload } = await open()
    expect(form().getData()).toMatchObject({ name: 'Shop', interval_minutes: 30, model: '' })
    await reload({ interval_minutes: 15 })
    expect(form().getData()['interval_minutes']).toBe(15)
    fixture.destroy()
  })

  it('holds a reloaded project back while the form has unsaved edits', async () => {
    const { fixture, page, form, settle, reload } = await open()
    form().setValue({ name: 'Shop, renamed' })
    await settle()
    expect(page.dirty()).toBe(true)
    const given = page.value()

    // handed to the form now, the edit would stay in the box but the form would call itself
    // clean: the save bar gone, the page left without a question, the edit lost
    await reload({ interval_minutes: 15, paused_reason: null })
    expect(page.value()).toBe(given)
    expect(page.dirty()).toBe(true)
    expect(form().dirty).toBe(true)
    expect(form().getData()).toMatchObject({ name: 'Shop, renamed', interval_minutes: 30 })
    fixture.destroy()
  })

  it('Discard shows the project as it was last read, not an empty form', async () => {
    const { fixture, root, page, form, settle, reload } = await open()
    form().setValue({ name: 'Shop, renamed' })
    await settle()
    await reload({ interval_minutes: 15 })
    root.querySelector<HTMLElement>('.discard')?.click()
    await settle()
    expect(form().getData()).toMatchObject({ name: 'Shop', interval_minutes: 15 })
    expect(page.dirty()).toBe(false)
    expect(page.canLeave()).toBe(true)
    fixture.destroy()
  })

  it('keeps the page and what is typed when a reload fails', async () => {
    const { fixture, page, form, settle, server } = await open()
    form().setValue({ name: 'Shop, renamed' })
    await settle()
    server.fails = true
    page.project.reload()
    await settle()
    expect(page.project.error()).toBeTruthy()
    // the last project read is still drawn, with the edit in it
    expect(page.shown()?.name).toBe('Shop')
    expect(form().getData()['name']).toBe('Shop, renamed')
    expect(page.dirty()).toBe(true)
    fixture.destroy()
  })
})
