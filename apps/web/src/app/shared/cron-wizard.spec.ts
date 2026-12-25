import { t } from '../core/i18n/i18n.service'
import {
  CRON_STEPS,
  SERVER_ZONE,
  cronEditStart,
  cronJobBody,
  cronJobPatch,
  cronStart,
  cronWizard,
  keptInterval,
  randomProblem,
  type CronJob,
} from './cron-wizard'
import { MODEL_OTHER } from './forms'

const job = (over: Partial<CronJob> = {}): CronJob => ({
  id: 7,
  project_id: 2,
  name: 'Find bugs',
  command: null,
  playbook: null,
  agent: 'claude',
  prompt: 'Look for bugs',
  use_board: true,
  fallback_agent: null,
  leftover: null,
  model: null,
  claude_agent: null,
  cron: '0 9 * * 1-5',
  interval_minutes: 30,
  card_tags: [],
  url: null,
  expect_status: null,
  timezone: null,
  random_minutes: 0,
  timeout_minutes: null,
  retries: 0,
  overlap: 'skip',
  ...over,
})

const options = {
  claude: { agents: [], models: [{ id: 'claude-opus-5-5', label: 'Opus', description: '' }] },
  codex: { models: [] },
}

/** The data as the steps hold it, with `change` applied to one step. */
const edited = (
  start: ReturnType<typeof cronEditStart>,
  step: keyof typeof CRON_STEPS,
  change: Record<string, unknown>,
) => ({ ...start, [CRON_STEPS[step]]: { ...start[CRON_STEPS[step]], ...change } })

describe('editing a cron job', () => {
  it('starts from the job as it is', () => {
    const start = cronEditStart(job({ model: 'claude-opus-5-5' }), options)
    expect(start[CRON_STEPS.what]).toMatchObject({
      project_id: '2',
      name: 'Find bugs',
      runs: 'claude',
    })
    expect(start[CRON_STEPS.task]).toMatchObject({
      prompt: 'Look for bugs',
      more: true,
      model_claude: 'claude-opus-5-5',
    })
    expect(start[CRON_STEPS.when]).toEqual({
      trigger: 'time',
      leftover_window: 'short',
      leftover_left: '0.3',
      leftover_within: '60',
      when: '0 9 * * 1-5',
      timezone: SERVER_ZONE,
      random_until: null,
    })
    // a model the list does not have is kept, typed in
    expect(cronEditStart(job({ model: 'my-model' }), options)[CRON_STEPS.task]).toMatchObject({
      model_claude: MODEL_OTHER,
      model_other: 'my-model',
    })
  })

  it('sends nothing when nothing changed', () => {
    const start = cronEditStart(job({ model: 'my-model' }), options)
    expect(cronJobPatch(start, start)).toEqual({})
  })

  it('sends only what changed', () => {
    const start = cronEditStart(job(), options)
    expect(cronJobPatch(start, edited(start, 'task', { prompt: 'Fix one card' }))).toEqual({
      prompt: 'Fix one card',
    })
    expect(cronJobPatch(start, edited(start, 'when', { when: '0 18 * * *' }))).toEqual({
      cron: '0 18 * * *',
    })
  })

  it('keeps an interval job on its interval unless a time is picked', () => {
    const interval = job({ cron: null, interval_minutes: 45 })
    const start = cronEditStart(interval, options)
    expect(start[CRON_STEPS.when]).toMatchObject({
      trigger: 'time',
      when: '',
      timezone: SERVER_ZONE,
      random_until: null,
    })
    expect(cronJobPatch(start, edited(start, 'what', { name: 'Renamed' }))).toEqual({
      name: 'Renamed',
    })
    expect(cronJobPatch(start, edited(start, 'when', { when: '0 9 * * *' }))).toEqual({
      cron: '0 9 * * *',
    })
    // its When may stay empty; a new job's may not
    const when = (interval: number | null) =>
      cronWizard(t, { projects: null, options, playbooks: [], interval }).forms[2]?.fields.find(
        (f) => f.key === 'when',
      )
    expect(when(45)?.required).toBeFalsy()
    expect(when(null)?.required).toBe(true)
  })

  it('the other agent takes over: Codex for a Claude job, and back', () => {
    const start = cronEditStart(job(), options)
    expect(start[CRON_STEPS.task]?.['fallback']).toBe(false)
    expect(cronJobPatch(start, edited(start, 'task', { fallback: true }))).toEqual({
      fallback_agent: 'codex',
    })
    const codexJob = cronEditStart(job({ agent: 'codex', fallback_agent: 'claude' }), options)
    expect(codexJob[CRON_STEPS.task]?.['fallback']).toBe(true)
    expect(cronJobPatch(codexJob, edited(codexJob, 'task', { fallback: false }))).toEqual({
      fallback_agent: null,
    })
  })

  it('runs before unused usage is lost: no time, a look every 10 minutes', () => {
    const start = cronEditStart(job(), options)
    const spends = cronJobPatch(
      start,
      edited(start, 'when', {
        trigger: 'leftover',
        leftover_window: 'week',
        leftover_left: '0.5',
        leftover_within: '1440',
      }),
    )
    expect(spends).toEqual({
      cron: null,
      interval_minutes: 10,
      leftover: { window: 'week', left: 0.5, within_minutes: 1440 },
    })
    // and back from such a job to set times
    const leftoverJob = job({
      cron: null,
      interval_minutes: 10,
      leftover: { window: 'short', left: 0.3, within_minutes: 60 },
    })
    const back = cronEditStart(leftoverJob, options)
    expect(back[CRON_STEPS.when]).toMatchObject({
      trigger: 'leftover',
      leftover_window: 'short',
      leftover_left: '0.3',
      leftover_within: '60',
    })
    expect(
      cronJobPatch(back, edited(back, 'when', { trigger: 'time', when: '0 9 * * *' })),
    ).toEqual({ cron: '0 9 * * *', leftover: null })
  })

  it('a leftover job turned into set times must be given a time', () => {
    const leftoverJob = job({
      cron: null,
      interval_minutes: 10,
      leftover: { window: 'short', left: 0.3, within_minutes: 60 },
    })
    // its ten minutes are how often it looks, not an interval to keep: with When left empty it
    // would be saved as a plain job that runs every ten minutes
    expect(keptInterval(leftoverJob)).toBeNull()
    expect(keptInterval(job({ cron: null, interval_minutes: 45 }))).toBe(45)
    expect(keptInterval(job())).toBeNull()
    expect(keptInterval(null)).toBeNull()
    const when = cronWizard(t, {
      projects: null,
      options,
      playbooks: [],
      interval: keptInterval(leftoverJob),
    }).forms[2]?.fields.find((f) => f.key === 'when')
    expect(when?.required).toBe(true)
    expect(when?.help).toBeUndefined()
  })

  it('names the server’s time zone, never this browser’s', () => {
    const own = (zone: { serverZone?: string | null } = {}) =>
      cronWizard(t, { projects: null, options, playbooks: [], ...zone })
        .forms[2]?.fields.find((f) => f.key === 'timezone')
        ?.options?.find((o) => o.key === SERVER_ZONE)?.label
    expect(own({ serverZone: 'America/New_York' })).toBe('The server’s own (America/New_York)')
    // not read yet, or the read failed: no zone is named, rather than the wrong one
    expect(own({ serverZone: null })).toBe('The server’s own')
    expect(own()).toBe('The server’s own')
  })

  it('offers the fallback only when this machine has both agents', () => {
    const keys = (o: typeof options | { claude: (typeof options)['claude']; codex: null }) =>
      (cronWizard(t, { projects: null, options: o, playbooks: [] }).forms[1]?.fields ?? []).map(
        (f) => f.key,
      )
    expect(keys(options)).toContain('fallback')
    expect(keys({ claude: options.claude, codex: null })).not.toContain('fallback')
  })

  it('clears what the old kind ran when the kind changes', () => {
    const start = cronEditStart(job({ model: 'claude-opus-5-5' }), options)
    const data = {
      ...edited(start, 'what', { runs: 'command' }),
      [CRON_STEPS.task]: { ...start[CRON_STEPS.task], command: 'bun test', card_tags: ['ci'] },
    }
    expect(cronJobPatch(start, data)).toMatchObject({
      agent: null,
      fallback_agent: null,
      leftover: null,
      prompt: null,
      model: null,
      claude_agent: null,
      playbook: null,
      command: 'bun test',
      card_tags: ['ci'],
    })
  })

  it('a command that ran over SSH or in Docker leaves its host when it becomes a URL check', () => {
    const start = cronEditStart(job({ agent: null, prompt: null, command: 'uptime' }), options)
    const data = edited(edited(start, 'what', { runs: 'url' }), 'task', {
      url: 'https://example.com',
    })
    expect(cronJobPatch(start, data)).toMatchObject({
      command: null,
      ssh_host: null,
      docker_image: null,
      url: 'https://example.com',
    })
    // still a command: the wizard does not show the host, so it does not touch it
    const same = cronJobPatch(start, edited(start, 'task', { command: 'uptime -p' }))
    expect(same).toEqual({ command: 'uptime -p' })
  })

  it('another kind at the same times sends no time: it would move a Run now still waiting', () => {
    for (const over of [
      { cron: null, interval_minutes: 60 },
      { cron: '0 9 * * *', timezone: 'Asia/Bangkok', random_minutes: 240 },
    ]) {
      const start = cronEditStart(
        job({ agent: null, prompt: null, command: 'true', ...over }),
        options,
      )
      const data = edited(edited(start, 'what', { runs: 'url' }), 'task', {
        url: 'https://example.com',
      })
      const patch = cronJobPatch(start, data)
      expect(patch).toMatchObject({ command: null, url: 'https://example.com' })
      for (const key of ['name', 'cron', 'interval_minutes', 'timezone', 'random_minutes'])
        expect(patch).not.toHaveProperty(key)
      // a time picked along with it is sent
      const moved = edited(data, 'when', { when: '0 18 * * *' })
      expect(cronJobPatch(start, moved)).toMatchObject({ cron: '0 18 * * *' })
    }
  })

  it('a URL check, its options and its zone', () => {
    const start = cronStart(options, '2')
    const data = {
      ...start,
      [CRON_STEPS.what]: { project_id: '2', name: 'Site is up', runs: 'url' },
      [CRON_STEPS.task]: {
        ...start[CRON_STEPS.task],
        url: ' https://example.com/health ',
        expect_status: '200',
        job_more: true,
        retries: 2,
        overlap: 'queue',
      },
      [CRON_STEPS.when]: { when: '*/5 * * * *', timezone: 'Asia/Bangkok' },
    }
    expect(cronJobBody(data)).toEqual({
      project: '2',
      body: {
        name: 'Site is up',
        cron: '*/5 * * * *',
        timezone: 'Asia/Bangkok',
        random_minutes: 0,
        url: 'https://example.com/health',
        expect_status: 200,
        card_tags: [],
        timeout_minutes: null,
        retries: 2,
        overlap: 'queue',
      },
    })
  })

  it('a job that has options opens them; the server’s clock is no zone', () => {
    const start = cronEditStart(
      job({ agent: null, prompt: null, command: 'bun test', timeout_minutes: 5, retries: 1 }),
      options,
    )
    expect(start[CRON_STEPS.task]).toMatchObject({ job_more: true, timeout_command: 5, retries: 1 })
    expect(cronJobPatch(start, start)).toEqual({})
    expect(cronJobPatch(start, edited(start, 'when', { timezone: 'UTC' }))).toEqual({
      timezone: 'UTC',
    })
    expect(cronJobPatch(start, edited(start, 'task', { timeout_command: '' }))).toEqual({
      timeout_minutes: null,
    })
  })
})

describe('a random time', () => {
  const start = cronEditStart(job(), options)

  it('is saved as the window from the time picked to "until"', () => {
    expect(start[CRON_STEPS.when]?.['random_until']).toBeNull()
    expect(cronJobPatch(start, edited(start, 'when', { random_until: '13:00' }))).toEqual({
      random_minutes: 240,
    })
    expect(
      cronJobBody(edited(cronStart(options, '2'), 'when', { random_until: '10:30' })).body,
    ).toMatchObject({ cron: '0 9 * * 1-5', random_minutes: 90 })
  })

  it('shows where a job’s window ends, and clearing it runs on the time again', () => {
    const random = cronEditStart(job({ random_minutes: 240 }), options)
    expect(random[CRON_STEPS.when]?.['random_until']).toBe('13:00')
    expect(cronJobPatch(random, random)).toEqual({})
    expect(cronJobPatch(random, edited(random, 'when', { random_until: null }))).toEqual({
      random_minutes: 0,
    })
    // another time, the same "until": the window follows
    expect(cronJobPatch(random, edited(random, 'when', { when: '0 11 * * 1-5' }))).toEqual({
      cron: '0 11 * * 1-5',
      random_minutes: 120,
    })
  })

  it('needs one time a day to start from', () => {
    expect(randomProblem(start)).toBeNull()
    expect(randomProblem(edited(start, 'when', { random_until: '13:00' }))).toBeNull()
    expect(
      randomProblem(edited(start, 'when', { when: '*/15 * * * *', random_until: '13:00' })),
    ).toBe('cron.wizard.randomNeedsTime')
    // an interval job that keeps its interval has no time either
    expect(randomProblem(edited(start, 'when', { when: '', random_until: '13:00' }))).toBe(
      'cron.wizard.randomNeedsTime',
    )
  })
})
