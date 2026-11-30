import { TestBed, type ComponentFixture } from '@angular/core/testing'
import type { BahtCheckbox, BahtNumber } from '@20baht/ui'
import { Api } from '@kammacron/kit'
import { of } from 'rxjs'

import { UsagePaceComponent } from './usage-pace.component'

/** A fake server: the quota it holds, and the patches sent to it. */
const server = (quota: Record<string, unknown> = {}) => {
  const patches: unknown[] = []
  const api = {
    settings: {
      get: () => of({ quota }),
      patch: (patch: unknown) => {
        patches.push(patch)
        return of({})
      },
    },
  }
  return { api, patches }
}

/** Flush Angular and the elements. */
const settle = async (fixture: ComponentFixture<UsagePaceComponent>) => {
  const root = fixture.nativeElement as HTMLElement
  for (let pass = 0; pass < 3; pass++) {
    fixture.detectChanges()
    await fixture.whenStable()
    await Promise.all(
      [
        ...root.querySelectorAll<BahtNumber>(
          'baht-workflow, baht-form, baht-number, baht-checkbox',
        ),
      ].map((el) => el.updateComplete),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return root
}

const page = async (quota: Record<string, unknown> = {}) => {
  const { api, patches } = server(quota)
  TestBed.configureTestingModule({
    providers: [{ provide: Api, useValue: { client: { api } } }],
  })
  const fixture = TestBed.createComponent(UsagePaceComponent)
  const root = await settle(fixture)
  const of_ = (agent: string) => ({
    box:
      [...root.querySelectorAll<BahtCheckbox>('baht-checkbox')].find(
        (el) => el.field.key === `${agent}_enabled`,
      ) ?? null,
    percent:
      [...root.querySelectorAll<BahtNumber>('baht-number')].find(
        (el) => el.field.key === `${agent}_percent`,
      ) ?? null,
  })
  const save = () =>
    [...root.querySelectorAll<HTMLElement>('baht-button')]
      .find((b) => b.textContent.includes('Save'))
      ?.click()
  return { fixture, root, patches, of: of_, save }
}

const input = (el: HTMLElement | null, key: string, value: unknown) =>
  el?.dispatchEvent(new CustomEvent('baht-input', { detail: { key, value }, bubbles: true }))

describe('Settings → Usage pace', () => {
  it('off at first: the percent cannot be typed until the box is ticked', async () => {
    const { fixture, of: row } = await page()
    expect(row('claude').box?.value).toBe(false)
    expect(row('claude').percent?.disabled).toBe(true)
    expect(row('codex').percent?.disabled).toBe(true)
    input(row('claude').box, 'claude_enabled', true)
    await settle(fixture)
    expect(row('claude').percent?.disabled).toBe(false)
    expect(row('codex').percent?.disabled).toBe(true)
    fixture.destroy()
  })

  it('ticked and saved: the agent changed is sent, its percent as a fraction', async () => {
    const { fixture, of: row, patches, save } = await page()
    expect(row('claude').percent?.value).toBe(70)
    input(row('claude').box, 'claude_enabled', true)
    await settle(fixture)
    save()
    await settle(fixture)
    expect(patches).toEqual([{ quota: { claude: { enabled: true, weekly_target: 0.7 } } }])
    fixture.destroy()
  })

  it('discarded: back to the saved rows, the percent shut again', async () => {
    const { fixture, root, of: row, patches } = await page()
    input(row('claude').box, 'claude_enabled', true)
    await settle(fixture)
    ;[...root.querySelectorAll<HTMLElement>('baht-button')]
      .find((b) => b.textContent.includes('Discard'))
      ?.click()
    await settle(fixture)
    expect(row('claude').box?.value).toBe(false)
    expect(row('claude').percent?.disabled).toBe(true)
    expect(root.textContent).not.toContain('Discard')
    expect(patches).toEqual([])
    fixture.destroy()
  })

  it('a saved quota shows as it is; a percent out of 5 to 100 is not sent', async () => {
    const {
      fixture,
      of: row,
      patches,
      save,
    } = await page({
      codex: { enabled: true, weekly_target: 0.4 },
    })
    expect(row('codex').box?.value).toBe(true)
    expect(row('codex').percent?.value).toBe(40)
    input(row('codex').percent, 'codex_percent', 150)
    await settle(fixture)
    save()
    await settle(fixture)
    expect(patches).toEqual([])
    input(row('codex').percent, 'codex_percent', 50)
    await settle(fixture)
    save()
    await settle(fixture)
    expect(patches).toEqual([{ quota: { codex: { enabled: true, weekly_target: 0.5 } } }])
    fixture.destroy()
  })
})
