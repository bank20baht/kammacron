import { TestBed, type ComponentFixture } from '@angular/core/testing'
import type { BahtMeter } from '@20baht/dashboard/element'
import { Api } from '@kammacron/kit'
import { of } from 'rxjs'

import { UsageLimitsComponent } from './limits.component'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR

/** Codex's windows, as its session files give them. */
const codex = {
  windows: [
    {
      key: 'primary',
      minutes: 300,
      used: 1,
      resets_at: new Date(Date.now() + HOUR).toISOString(),
    },
  ],
  plan: 'plus',
  as_of: new Date().toISOString(),
  run_id: null,
}

/** Claude's windows, the weekly one resetting at `resets`, with the quota and hold given. */
const limits = (
  resets: number,
  used: number,
  quota: Record<string, unknown>,
  hold: { until: number; reason: string } | null = null,
) => ({
  claude: {
    windows: [
      {
        key: 'five_hour',
        minutes: 300,
        used: 0.1,
        resets_at: new Date(Date.now() + HOUR).toISOString(),
      },
      { key: 'seven_day', minutes: 7 * 24 * 60, used, resets_at: new Date(resets).toISOString() },
    ],
    plan: null,
    as_of: new Date().toISOString(),
    run_id: 1,
  },
  codex: null as typeof codex | null,
  quota,
  claude_hold: hold,
  codex_hold: null as { until: number; reason: string } | null,
})

const settle = async (fixture: ComponentFixture<UsageLimitsComponent>) => {
  const root = fixture.nativeElement as HTMLElement
  for (let pass = 0; pass < 3; pass++) {
    fixture.detectChanges()
    await fixture.whenStable()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return root
}

const show = async (answer: ReturnType<typeof limits>) => {
  TestBed.configureTestingModule({
    providers: [
      { provide: Api, useValue: { client: { api: { limits: { get: () => of(answer) } } } } },
    ],
  })
  const fixture = TestBed.createComponent(UsageLimitsComponent)
  const root = await settle(fixture)
  const meters = [...root.querySelectorAll<BahtMeter>('baht-meter')]
  return { fixture, root, fiveHour: meters[0], week: meters[1] }
}

const on = { claude: { enabled: true, weekly_target: 0.7 } }

describe('the limits bar: the weekly pace marker', () => {
  // the week's start is the reset less seven days; the day it is now is the days begun since
  for (const [day, sinceStart] of [
    [1, HOUR],
    [3, 2.5 * DAY],
    [7, 6.9 * DAY],
  ] as const) {
    it(`day ${String(day)}: the pace marker is at ${String(day)}/7 of the target`, async () => {
      const { fixture, week } = await show(limits(Date.now() - sinceStart + 7 * DAY, 0.05, on))
      expect(week?.markers).toHaveLength(1)
      expect(week?.markers[0]?.value).toBeCloseTo((0.7 * day) / 7, 5)
      expect(week?.markers[0]?.label).toBe('Pace allows')
      // the window's time stays beside it
      expect(week?.expected).toBeCloseTo(sinceStart / (7 * DAY), 2)
      fixture.destroy()
    })
  }

  it('says what is allowed, and that cards wait once it is spent', async () => {
    const { fixture, root, week, fiveHour } = await show(
      limits(Date.now() - 1.5 * DAY + 7 * DAY, 0.6, on),
    )
    expect(root.querySelector('.pace')?.textContent.trim()).toBe(
      'Pace: 20% allowed by today · 60% used → cards wait',
    )
    expect(week?.markers[0]?.tone).toBe('warning')
    // the pace is the weekly window's: the five-hour one has no second tick
    expect(fiveHour?.markers).toEqual([])
    fixture.destroy()
  })

  it('off: only the window’s time is marked, and no pace line', async () => {
    const resets = Date.now() + 3.5 * DAY
    const { fixture, root, week, fiveHour } = await show(limits(resets, 0.6, {}))
    expect(week?.expected).toBeCloseTo(0.5, 2)
    expect(fiveHour?.expected).toBeCloseTo(0.8, 2)
    expect(week?.markers).toEqual([])
    expect(root.querySelector('.pace')).toBeNull()
    fixture.destroy()
  })

  it('while Claude is held, until when', async () => {
    const until = new Date('2026-11-30T09:05:00').getTime()
    const { fixture, root } = await show(
      limits(Date.now() + DAY, 0.2, {}, { until, reason: 'Claude usage limit reached' }),
    )
    expect(root.querySelector('.holding')?.textContent.trim()).toBe(
      'Waiting until 2026-11-30 09:05: Claude usage limit reached',
    )
    fixture.destroy()
  })

  it('while Codex is held, until when, under Codex', async () => {
    const until = new Date('2026-11-30T09:05:00').getTime()
    const { fixture, root } = await show({
      ...limits(Date.now() + DAY, 0.2, {}),
      codex,
      codex_hold: { until, reason: 'Codex usage limit reached' },
    })
    const held = [...root.querySelectorAll('.holding')].map((p) => p.textContent.trim())
    expect(held).toEqual(['Waiting until 2026-11-30 09:05: Codex usage limit reached'])
    fixture.destroy()
  })
})
