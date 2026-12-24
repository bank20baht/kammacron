import { TestBed, type ComponentFixture } from '@angular/core/testing'
import type { BahtWorkflow } from '@20baht/ui'
import { dialog } from '@20baht/ui/overlay'
import { Api } from '@kammacron/kit'
import { of, throwError } from 'rxjs'

import { SERVER_ZONE } from '../../shared/cron-wizard'
import { CronWizardComponent } from './cron-wizard.component'

/** Flush Angular and the elements. */
const settle = async (fixture: ComponentFixture<CronWizardComponent>) => {
  const root = fixture.nativeElement as HTMLElement
  for (let pass = 0; pass < 4; pass++) {
    fixture.detectChanges()
    await fixture.whenStable()
    await Promise.all(
      [...root.querySelectorAll<BahtWorkflow>('baht-workflow, baht-workflow *')].map(
        (el) => el.updateComplete,
      ),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return root
}

const open = async (systemFails = false) => {
  const api = {
    projects: () => ({ agents: { get: () => of({ claude: null, codex: null }) } }),
    system: {
      get: () =>
        systemFails
          ? throwError(() => ({ status: 500 }))
          : of({ timezone: 'America/New_York', tools: [] }),
    },
  }
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { client: { api } } }] })
  const fixture = TestBed.createComponent(CronWizardComponent)
  fixture.componentRef.setInput('projects', [{ id: 1, name: 'Shop', playbooks: [] }])
  fixture.componentRef.setInput('project', '1')
  fixture.componentRef.setInput('open', true)
  let closed = 0
  fixture.componentInstance.closed.subscribe(() => closed++)
  const root = await settle(fixture)
  const workflow = () => {
    const el = root.querySelector<BahtWorkflow>('baht-workflow')
    if (!el) throw new Error('no workflow')
    return el
  }
  /** Escape, × or the scrim, as the modal reports them. */
  const close = async (reason = 'escape') => {
    root
      .querySelector('baht-modal')
      ?.dispatchEvent(new CustomEvent('baht-close', { detail: { reason } }))
    await settle(fixture)
  }
  /** A person typing the job's name. */
  const type = async (value: string) => {
    const name = [...root.querySelectorAll<HTMLElement & { field?: { key: string } }>('*')].find(
      (el) => el.field?.key === 'name',
    )
    if (!name) throw new Error('no name field')
    name.dispatchEvent(
      new CustomEvent('baht-input', { detail: { key: 'name', value }, bubbles: true }),
    )
    await settle(fixture)
  }
  return { fixture, workflow, close, type, closed: () => closed }
}

describe('the cron job wizard', () => {
  afterEach(() => vi.restoreAllMocks())

  it('closes at once while nothing was entered', async () => {
    const confirm = vi.spyOn(dialog, 'confirm').mockResolvedValue(false)
    const wizard = await open()
    await wizard.close()
    expect(confirm).not.toHaveBeenCalled()
    expect(wizard.closed()).toBe(1)
    wizard.fixture.destroy()
  })

  it('asks before Escape throws away what was typed', async () => {
    const confirm = vi.spyOn(dialog, 'confirm').mockResolvedValue(false)
    const wizard = await open()
    await wizard.type('Nightly tests')
    await wizard.close()
    expect(confirm).toHaveBeenCalledTimes(1)
    // stay: still open, the name still there
    expect(wizard.closed()).toBe(0)
    expect(JSON.stringify(wizard.workflow().getData())).toContain('Nightly tests')

    confirm.mockResolvedValue(true)
    await wizard.close('scrim')
    expect(wizard.closed()).toBe(1)
    wizard.fixture.destroy()
  })

  const ownZone = (workflow: BahtWorkflow) =>
    workflow.workflow.forms
      .flatMap((form) => form.fields)
      .find((field) => field.key === 'timezone')
      ?.options?.find((option) => option.key === SERVER_ZONE)?.label

  it('names the zone the server says it is in', async () => {
    const wizard = await open()
    expect(ownZone(wizard.workflow())).toBe('The server’s own (America/New_York)')
    wizard.fixture.destroy()
  })

  it('names no zone when the server could not be asked', async () => {
    const wizard = await open(true)
    expect(ownZone(wizard.workflow())).toBe('The server’s own')
    wizard.fixture.destroy()
  })
})
