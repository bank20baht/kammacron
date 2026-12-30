import { TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { Api } from '@kammacron/kit'
import { of } from 'rxjs'

import { LiveService } from '../../services/live.service'
import { CronJobsComponent } from './cron-jobs.component'

const JOB = {
  id: 7,
  project_id: 1,
  name: 'Backup',
  command: './backup.sh',
  url: null,
  playbook: null,
  agent: null,
  prompt: null,
  create_card: null,
  claude_agent: null,
  model: null,
  fallback_agent: null,
  use_board: false,
  ssh_host: null,
  docker_image: null,
  timezone: null,
  cron: null,
  interval_minutes: 60,
  random_minutes: 0,
  leftover: null,
  enabled: true,
  fail_streak: 0,
  last_run_at: null,
  last_run_id: null,
  last_exit_code: 0,
  last_result: 'exit 0' as string | null,
  running_count: 0,
}

/** The list with one job in it, and what pressing a button of its row asks the server for. */
const show = async (job: Partial<typeof JOB>) => {
  const asked: string[] = []
  const post = (what: string) => ({
    post: () => {
      asked.push(what)
      return of({ ok: true })
    },
  })
  const api = { schedules: () => ({ 'run-now': post('run-now'), stop: post('stop') }) }
  const state = {
    status: 'live',
    data: [{ ...JOB, ...job }],
    error: undefined,
    pending: false,
  }
  const live = {
    subscribe: () => ({
      state: () => state,
      listen: () => () => undefined,
      close: () => undefined,
    }),
  }
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: LiveService, useValue: { live } },
      { provide: Api, useValue: { client: { api } } },
    ],
  })
  const fixture = TestBed.createComponent(CronJobsComponent)
  fixture.componentRef.setInput('projectId', '1')
  fixture.componentRef.setInput('projectName', 'Shop')
  fixture.detectChanges()
  await fixture.whenStable()
  const row = (fixture.nativeElement as HTMLElement).querySelector('.row')
  const button = (label: string) =>
    [...(row?.querySelectorAll<HTMLElement>('baht-button') ?? [])].find(
      (el) => el.textContent.trim() === label,
    )
  return { fixture, button, asked }
}

describe('a cron job in the list', () => {
  it('says how often it runs in the words the calendar uses', async () => {
    for (const [interval_minutes, words] of [
      [45, 'every 45 min'],
      [360, 'every 6 h'],
      [1440, 'daily'],
    ] as const) {
      const { fixture } = await show({ interval_minutes })
      expect((fixture.nativeElement as HTMLElement).querySelector('.row')?.textContent).toContain(
        words,
      )
      fixture.destroy()
      TestBed.resetTestingModule()
    }
  })

  it('has Stop while any of its runs goes, whatever the last one to end said', async () => {
    // two runs beside each other: the second ended with "exit 0", the first still goes
    const { fixture, button, asked } = await show({ running_count: 1, last_result: 'exit 0' })
    expect(button('Run now')).toBeUndefined()
    button('Stop')?.click()
    await fixture.whenStable()
    expect(asked).toEqual(['stop'])
    fixture.destroy()
  })

  it('has Run now once none goes', async () => {
    const { fixture, button, asked } = await show({ running_count: 0 })
    expect(button('Stop')).toBeUndefined()
    button('Run now')?.click()
    await fixture.whenStable()
    expect(asked).toEqual(['run-now'])
    fixture.destroy()
  })
})
