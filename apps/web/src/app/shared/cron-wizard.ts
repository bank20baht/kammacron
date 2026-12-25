import type { Condition, FieldDescriptor, Rule, WorkflowDefinition } from '@20baht/ui'

import type { Translate } from '../core/i18n/i18n.service'
import { MODEL_DEFAULT, MODEL_OTHER, NO_AGENT, scheduleKinds, type AgentOptions } from './forms'
import { randomMinutesUntil, randomUntil } from './cron'
import { SCHEDULE_KINDS, type ScheduleKind } from './schedule'

/*
 * A new cron job as three short steps, in a modal (from the board's New ▾, the Cron jobs page and a
 * project's settings): what (the project, the job's name, who does it), the task (the prompt, a
 * command or a playbook; the model and agent folded away) and when. One `<baht-workflow>`: its rules show each step only the fields of what was picked.
 */

/** The icons of what a job runs. */
const KIND_ICONS: Record<ScheduleKind, string> = {
  claude: 'sparkles',
  codex: 'code',
  command: 'terminal',
  url: 'globe',
  playbook: 'layers',
}

const AGENT_ICONS = { project: 'folder', user: 'users', plugin: 'layers' } as const

/** Radio cards while they fit a row or two; past that, a dropdown. */
const CARD_LIMIT = 6

/** Choices as radio cards, or as a dropdown when there are too many for cards. */
const choice = (
  base: {
    order: number
    key: string
    label: string
    help?: string
    required?: boolean
    value?: string
  },
  options: { key: string; label: string; description?: string; icon?: string }[],
): FieldDescriptor =>
  options.length <= CARD_LIMIT
    ? { ...base, type: 'radio', variant: 'card', options }
    : {
        ...base,
        type: 'dropdown',
        options: options.map(({ key, label, description }) => ({
          key,
          label: description ? `${label}: ${description}` : label,
        })),
      }

/** The Time zone choice that means the server's own clock (saved as no zone). */
export const SERVER_ZONE = '~server'

/**
 * The zones a job's times can be read in: the server's own first, then the ones this browser knows.
 * `server` is the zone the server says it is in (`GET /api/system`); never this browser's, which is
 * another clock whenever the board is opened from somewhere else. Unknown, the choice names none.
 */
const zoneOptions = (t: Translate, server: string | null) => {
  const own = Intl.DateTimeFormat().resolvedOptions().timeZone
  const known =
    'supportedValuesOf' in Intl ? Intl.supportedValuesOf('timeZone') : [own, 'UTC', 'Asia/Bangkok']
  return [
    {
      key: SERVER_ZONE,
      label: server
        ? t('forms.schedule.timezoneServer', { zone: server })
        : t('forms.schedule.timezoneServerUnknown'),
    },
    ...['UTC', ...known.filter((zone) => zone !== 'UTC')].map((zone) => ({
      key: zone,
      label: zone,
    })),
  ]
}

const OVERLAPS = ['skip', 'queue', 'parallel'] as const

/** How often a leftover job looks at its agent's window. */
const LEFTOVER_CHECK_MINUTES = 10
/** How much unspent a leftover job waits for, and how close to the reset (minutes). */
const LEFTOVER_LEFT = ['0.2', '0.3', '0.5', '0.7'] as const
const LEFTOVER_WITHIN = ['30', '60', '120', '360', '1440', '2880'] as const

/** A new job's time until one is picked: weekdays at 09:00. */
const FIRST_WHEN = '0 9 * * 1-5'

/** The steps' names: the keys the rules and the data use (each step's `label` is what shows). */
export const CRON_STEPS = { what: 'what', task: 'task', when: 'when' } as const

export type CronWizardInput = {
  /** The projects to pick from; null when the job's project is already known. */
  projects: readonly { id: number; name: string }[] | null
  options: AgentOptions | null
  playbooks: readonly string[]
  /**
   * Editing a job that runs every few minutes rather than at set times: When starts empty and may
   * stay so (the interval is kept); a time picked makes it a timed job.
   */
  interval?: number | null
  /** The server's time zone (an IANA name), for the choice that means its clock; null until read. */
  serverZone?: string | null
}

/** A Model field of one CLI: its default, its models, or another typed in. */
const modelField = (
  t: Translate,
  kind: 'claude' | 'codex',
  models: readonly { id: string; label: string; description: string }[],
) =>
  // a field the rules hide goes back to its `value`: Default, not nothing, when it opens again
  choice(
    { order: 5, key: `model_${kind}`, label: t('forms.schedule.model'), value: MODEL_DEFAULT },
    [
      {
        key: MODEL_DEFAULT,
        label: t('forms.schedule.modelDefault'),
        description: t(`forms.schedule.modelDefaultHelp.${kind}`),
      },
      ...models.map((m) => ({ key: m.id, label: m.label, description: m.description })),
      {
        key: MODEL_OTHER,
        label: t('forms.schedule.modelOtherCard'),
        description: t('forms.schedule.modelOtherHelp'),
      },
    ],
  )

/** Shows the fields while `when` holds, hides them otherwise. */
const showWhen = (id: string, when: Condition, form: string, fields: string[]): Rule => ({
  id,
  when,
  then: fields.map((field) => ({ action: 'show' as const, target: { form, field } })),
  else: fields.map((field) => ({ action: 'hide' as const, target: { form, field } })),
})

export const cronWizard = (t: Translate, c: CronWizardInput): WorkflowDefinition => {
  const s = CRON_STEPS
  const kinds = scheduleKinds(c.options)
  const agents = c.options?.claude?.agents ?? []
  const claudeModels = c.options?.claude?.models ?? []
  const codexModels = c.options?.codex?.models ?? []
  /** Both agents are on this machine: either may take over the other's job. */
  const both = Boolean(c.options?.claude && c.options.codex)

  const what: FieldDescriptor[] = [
    ...(c.projects && c.projects.length > 1
      ? [
          {
            order: 1,
            type: 'dropdown' as const,
            key: 'project_id',
            label: t('forms.newCard.project'),
            required: true,
            options: c.projects.map((p) => ({ key: String(p.id), label: p.name })),
          },
        ]
      : // the project is known: kept in the run, not asked
        [{ order: 1, type: 'text' as const, key: 'project_id', label: '', hidden: true }]),
    {
      order: 2,
      type: 'text',
      key: 'name',
      label: t('forms.schedule.scheduleName'),
      placeholder: t('cron.wizard.namePlaceholder'),
      help: t('cron.wizard.nameHelp'),
      required: true,
    },
    {
      order: 3,
      type: 'radio',
      variant: 'card',
      key: 'runs',
      label: t('cron.wizard.runs'),
      required: true,
      options: kinds.map((key) => ({
        key,
        label: t(`project.schedules.kind.${key}`),
        description: t(`forms.schedule.kindHelp.${key}`),
        icon: KIND_ICONS[key],
      })),
    },
  ]

  const task: FieldDescriptor[] = [
    {
      order: 1,
      type: 'textarea',
      key: 'prompt',
      label: t('forms.schedule.prompt'),
      placeholder: t('forms.schedule.promptPlaceholder'),
      help: t('forms.schedule.promptHelp'),
      required: true,
    },
    {
      order: 2,
      type: 'checkbox',
      key: 'use_board',
      value: true,
      label: t('forms.schedule.useBoard'),
      help: t('forms.schedule.useBoardHelp'),
    },
    ...(both
      ? [
          {
            order: 2,
            type: 'checkbox' as const,
            key: 'fallback',
            value: false,
            label: t('forms.schedule.fallback'),
            help: t('forms.schedule.fallbackHelp'),
          },
        ]
      : []),
    { order: 3, type: 'toggle', key: 'more', value: false, label: t('cron.wizard.more') },
    ...(agents.length
      ? [
          choice(
            {
              order: 4,
              key: 'claude_agent',
              value: NO_AGENT,
              label: t('forms.schedule.agent'),
              help: t('forms.schedule.agentHelp'),
            },
            [
              {
                key: NO_AGENT,
                label: t('forms.schedule.noAgent'),
                description: t('forms.schedule.noAgentHelp'),
                icon: 'sparkles',
              },
              ...agents.map((a) => ({
                key: a.name,
                label: a.name,
                description: a.description || t(`forms.schedule.agentSource.${a.source}`),
                icon: AGENT_ICONS[a.source],
              })),
            ],
          ),
        ]
      : []),
    ...(claudeModels.length ? [modelField(t, 'claude', claudeModels)] : []),
    ...(codexModels.length ? [modelField(t, 'codex', codexModels)] : []),
    {
      order: 6,
      type: 'text',
      key: 'model_other',
      label: t('forms.schedule.modelOther'),
      placeholder: 'claude-sonnet-5-5',
      width: '1/2',
    },
    {
      order: 7,
      type: 'text',
      key: 'command',
      label: t('forms.schedule.command'),
      placeholder: 'curl -fsS --max-time 10 https://example.com/health',
      help: t('forms.schedule.commandHelp'),
      required: true,
    },
    {
      order: 7,
      type: 'text',
      key: 'url',
      label: t('forms.schedule.url'),
      placeholder: 'https://example.com/health',
      help: t('forms.schedule.urlHelp'),
      required: true,
    },
    {
      order: 8,
      type: 'number',
      key: 'expect_status',
      label: t('forms.schedule.expectStatus'),
      help: t('forms.schedule.expectStatusHelp'),
      placeholder: '200',
      width: '1/2',
    },
    {
      order: 8,
      type: 'tags',
      key: 'card_tags',
      label: t('forms.schedule.cardTags'),
      help: t('forms.schedule.cardTagsHelp'),
    },
    { order: 9, type: 'toggle', key: 'job_more', value: false, label: t('forms.schedule.jobMore') },
    {
      order: 10,
      type: 'number',
      key: 'timeout_command',
      label: t('forms.schedule.timeout'),
      help: t('forms.schedule.timeoutHelp.command'),
      placeholder: '30',
      width: '1/2',
    },
    {
      order: 10,
      type: 'number',
      key: 'timeout_url',
      label: t('forms.schedule.timeout'),
      help: t('forms.schedule.timeoutHelp.url'),
      width: '1/2',
    },
    {
      order: 11,
      type: 'number',
      key: 'retries',
      value: 0,
      label: t('forms.schedule.retries'),
      help: t('forms.schedule.retriesHelp'),
      width: '1/2',
    },
    choice(
      { order: 12, key: 'overlap', value: 'skip', label: t('forms.schedule.overlap') },
      OVERLAPS.map((key) => ({
        key,
        label: t(`forms.schedule.overlapOption.${key}`),
        description: t(`forms.schedule.overlapHelp.${key}`),
      })),
    ),
    {
      order: 13,
      type: 'dropdown',
      key: 'playbook',
      label: t('forms.schedule.playbook'),
      help: c.playbooks.length
        ? t('forms.schedule.playbookHelp')
        : t('project.schedules.noPlaybook'),
      required: true,
      width: '1/2',
      options: c.playbooks.map((name) => ({ key: name, label: name })),
    },
  ]

  const when: FieldDescriptor[] = [
    choice(
      { order: 0, key: 'trigger', value: 'time', label: t('forms.schedule.trigger') },
      (['time', 'leftover'] as const).map((key) => ({
        key,
        label: t(`forms.schedule.triggerOption.${key}`),
        description: t(`forms.schedule.triggerHelp.${key}`),
        icon: key === 'time' ? 'clock' : 'hourglass',
      })),
    ),
    choice(
      {
        order: 4,
        key: 'leftover_window',
        value: 'short',
        label: t('forms.schedule.leftoverWindow'),
      },
      (['short', 'week'] as const).map((key) => ({
        key,
        label: t(`forms.schedule.leftoverWindowOption.${key}`),
      })),
    ),
    {
      order: 5,
      type: 'dropdown',
      key: 'leftover_left',
      value: '0.3',
      label: t('forms.schedule.leftoverLeft'),
      width: '1/2',
      options: LEFTOVER_LEFT.map((key) => ({
        key,
        label: t('forms.schedule.leftoverLeftOption', { percent: Math.round(Number(key) * 100) }),
      })),
    },
    {
      order: 6,
      type: 'dropdown',
      key: 'leftover_within',
      value: '60',
      label: t('forms.schedule.leftoverWithin'),
      help: t('forms.schedule.leftoverHelp'),
      width: '1/2',
      options: LEFTOVER_WITHIN.map((key) => ({
        key,
        label: t(`forms.schedule.leftoverWithinOption.${key}`),
      })),
    },
    {
      order: 1,
      type: 'schedule',
      key: 'when',
      label: t('project.schedules.when'),
      // a week read Monday first, as the board's people read it
      week_starts: 'mon',
      ...(c.interval
        ? { help: t('cron.wizard.keepInterval', { minutes: c.interval }) }
        : { required: true }),
    },
    {
      order: 2,
      type: 'time',
      key: 'random_until',
      label: t('forms.schedule.randomUntil'),
      help: t('forms.schedule.randomUntilHelp'),
      width: '1/2',
    },
    {
      order: 3,
      type: 'dropdown',
      key: 'timezone',
      value: SERVER_ZONE,
      label: t('forms.schedule.timezone'),
      help: t('forms.schedule.timezoneHelp'),
      width: '1/2',
      options: zoneOptions(t, c.serverZone ?? null),
    },
  ]

  const runs = (op: 'eq' | 'in', value: unknown): Condition => ({
    field: `${s.what}.runs`,
    op,
    value,
  })
  const more: Condition = { field: `${s.task}.more`, op: 'eq', value: true }
  const jobMore: Condition = { field: `${s.task}.job_more`, op: 'eq', value: true }
  const isJob = runs('in', ['command', 'url'])
  /** The model is typed in: "Other…" picked, or the CLI lists none. */
  const typed = (kind: 'claude' | 'codex', listed: boolean): Condition =>
    listed
      ? {
          and: [
            runs('eq', kind),
            { field: `${s.task}.model_${kind}`, op: 'eq', value: MODEL_OTHER },
          ],
        }
      : runs('eq', kind)

  const isAgent = runs('in', ['claude', 'codex'])
  const leftover: Condition = {
    and: [isAgent, { field: `${s.when}.trigger`, op: 'eq', value: 'leftover' }],
  }
  const rules: Rule[] = [
    showWhen('trigger', isAgent, s.when, ['trigger']),
    showWhen('leftover', leftover, s.when, ['leftover_window', 'leftover_left', 'leftover_within']),
    showWhen(
      'time',
      {
        or: [
          runs('in', ['command', 'url', 'playbook']),
          { field: `${s.when}.trigger`, op: 'ne', value: 'leftover' },
        ],
      },
      s.when,
      ['when', 'random_until', 'timezone'],
    ),
    showWhen('agent-task', runs('in', ['claude', 'codex']), s.task, [
      'prompt',
      'use_board',
      ...(both ? ['fallback'] : []),
      'more',
    ]),
    showWhen('command-task', runs('eq', 'command'), s.task, ['command']),
    showWhen('url-task', runs('eq', 'url'), s.task, ['url', 'expect_status']),
    showWhen('job-task', isJob, s.task, ['card_tags', 'job_more']),
    showWhen('job-more', { and: [jobMore, isJob] }, s.task, ['retries', 'overlap']),
    showWhen('timeout-command', { and: [jobMore, runs('eq', 'command')] }, s.task, [
      'timeout_command',
    ]),
    showWhen('timeout-url', { and: [jobMore, runs('eq', 'url')] }, s.task, ['timeout_url']),
    showWhen('playbook-task', runs('eq', 'playbook'), s.task, ['playbook']),
    ...(agents.length
      ? [showWhen('agent', { and: [more, runs('eq', 'claude')] }, s.task, ['claude_agent'])]
      : []),
    ...(claudeModels.length
      ? [showWhen('model-claude', { and: [more, runs('eq', 'claude')] }, s.task, ['model_claude'])]
      : []),
    ...(codexModels.length
      ? [showWhen('model-codex', { and: [more, runs('eq', 'codex')] }, s.task, ['model_codex'])]
      : []),
    showWhen(
      'model-other',
      {
        and: [
          more,
          {
            or: [typed('claude', claudeModels.length > 0), typed('codex', codexModels.length > 0)],
          },
        ],
      },
      s.task,
      ['model_other'],
    ),
  ]

  return {
    workflow_id: 'cron-job',
    forms: [
      {
        form_id: 'cron-what',
        form_name: s.what,
        label: t('cron.wizard.steps.what'),
        order: 1,
        fields: what,
      },
      {
        form_id: 'cron-task',
        form_name: s.task,
        label: t('cron.wizard.steps.task'),
        order: 2,
        fields: task,
      },
      {
        form_id: 'cron-when',
        form_name: s.when,
        label: t('cron.wizard.steps.when'),
        order: 3,
        fields: when,
      },
    ],
    rules,
  }
}

type Data = Record<string, Record<string, unknown> | undefined>

/** The agent that takes over the other's job at its usage limit. */
const OTHER_AGENT = { claude: 'codex', codex: 'claude' } as const

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** What a new job runs first: the first agent this machine has, else a command. */
const firstKind = (options: AgentOptions | null): ScheduleKind =>
  scheduleKinds(options)[0] ?? 'command'

/** The data a new run starts from. */
export const cronStart = (
  options: AgentOptions | null,
  projectId: string | null,
): Record<string, Record<string, unknown>> => {
  const s = CRON_STEPS
  return {
    [s.what]: { project_id: projectId, runs: firstKind(options) },
    [s.task]: {
      use_board: true,
      fallback: false,
      more: false,
      model_claude: MODEL_DEFAULT,
      model_codex: MODEL_DEFAULT,
      claude_agent: NO_AGENT,
      job_more: false,
      retries: 0,
      overlap: 'skip',
    },
    [s.when]: { trigger: 'time', when: FIRST_WHEN, timezone: SERVER_ZONE, ...LEFTOVER_START },
  }
}

const kindOf = (v: unknown): ScheduleKind =>
  typeof v === 'string' && (SCHEDULE_KINDS as readonly string[]).includes(v)
    ? (v as ScheduleKind)
    : 'command'

/** The model as the API takes it: null for the CLI's default, the typed name for "Other…". */
const modelOf = (task: Record<string, unknown>, kind: 'claude' | 'codex'): string | null => {
  if (task['more'] !== true) return null
  const picked = text(task[`model_${kind}`])
  if (picked === null || picked === MODEL_OTHER) return text(task['model_other'])
  return picked === MODEL_DEFAULT ? null : picked
}

/** A whole number a number field holds (it may hand a string), or null when it is empty. */
const whole = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isInteger(n) ? n : null
}

/** How a command or URL job runs: its timeout, retries and what a time does when the last still goes. */
const jobOptions = (task: Record<string, unknown>, kind: 'command' | 'url') => {
  const overlap = text(task['overlap'])
  return {
    timeout_minutes: whole(task[`timeout_${kind}`]),
    retries: whole(task['retries']) ?? 0,
    overlap: OVERLAPS.find((o) => o === overlap) ?? 'skip',
  }
}

/** What a new job's leftover fields start from: the 5-hour window, 30% left, an hour to go. */
const LEFTOVER_START = { leftover_window: 'short', leftover_left: '0.3', leftover_within: '60' }

/** The leftover condition the When step holds, as the API takes it; null when it runs on its times. */
const leftoverOf = (when: Record<string, unknown>) => {
  if (when['trigger'] !== 'leftover') return null
  return {
    window: when['leftover_window'] === 'week' ? ('week' as const) : ('short' as const),
    left: Number(text(when['leftover_left']) ?? '0.3'),
    within_minutes: Number(text(when['leftover_within']) ?? '60'),
  }
}

/** The new job as `POST /projects/:id/schedules` takes it, and the project it goes to. */
export const cronJobBody = (data: Data) => {
  const s = CRON_STEPS
  const what = data[s.what] ?? {}
  const task = data[s.task] ?? {}
  const when = data[s.when] ?? {}
  const kind = kindOf(what['runs'])
  const project = text(what['project_id'])
  const zone = text(when['timezone'])
  const cron = text(when['when']) ?? ''
  const base = {
    name: text(what['name']) ?? '',
    cron,
    timezone: zone === SERVER_ZONE ? null : zone,
    // the window's length, from the time picked to "until"; 0 runs on the time itself
    random_minutes: randomMinutesUntil(cron, text(when['random_until']) ?? '') ?? 0,
  }
  if (kind === 'claude' || kind === 'codex') {
    const agent = task['more'] === true && kind === 'claude' ? text(task['claude_agent']) : null
    const spends = leftoverOf(when)
    return {
      project,
      body: {
        ...base,
        // a leftover job looks at its window every few minutes, not at set times
        ...(spends
          ? {
              cron: null,
              interval_minutes: LEFTOVER_CHECK_MINUTES,
              timezone: null,
              random_minutes: 0,
            }
          : {}),
        leftover: spends,
        agent: kind,
        prompt: text(task['prompt']),
        use_board: task['use_board'] === true,
        fallback_agent: task['fallback'] === true ? OTHER_AGENT[kind] : null,
        model: modelOf(task, kind),
        claude_agent: agent === NO_AGENT ? null : agent,
      },
    }
  }
  if (kind === 'playbook') return { project, body: { ...base, playbook: text(task['playbook']) } }
  const tags = task['card_tags']
  const cardTags = Array.isArray(tags) ? (tags as string[]) : []
  if (kind === 'url')
    return {
      project,
      body: {
        ...base,
        url: text(task['url']),
        expect_status: whole(task['expect_status']),
        card_tags: cardTags,
        ...jobOptions(task, 'url'),
      },
    }
  return {
    project,
    body: {
      ...base,
      command: text(task['command']),
      card_tags: cardTags,
      ...jobOptions(task, 'command'),
    },
  }
}

/**
 * Why the random time as filled in cannot be saved, as the message's key: "until" is set and
 * When names no one time of day to start from (every few minutes, a list of hours). Null when it can.
 */
export const randomProblem = (data: Data) => {
  const when = data[CRON_STEPS.when] ?? {}
  if (leftoverOf(when)) return null // no time at all, so no window around one
  const until = text(when['random_until'])
  if (until === null) return null
  return randomMinutesUntil(text(when['when']) ?? '', until) === null
    ? ('cron.wizard.randomNeedsTime' as const)
    : null
}

/** A job as `GET /projects/:id/schedules` lists it, as far as editing it needs. */
export type CronJob = {
  id: number
  project_id: number
  name: string
  command: string | null
  playbook: string | null
  agent: string | null
  prompt: string | null
  use_board: boolean
  fallback_agent: string | null
  leftover: { window: 'short' | 'week'; left: number; within_minutes: number } | null
  model: string | null
  claude_agent: string | null
  cron: string | null
  interval_minutes: number
  card_tags: string[]
  url: string | null
  expect_status: number | null
  timezone: string | null
  random_minutes: number
  timeout_minutes: number | null
  retries: number
  overlap: string
}

/**
 * The interval a job being edited may keep with no time picked: a plain interval job's, nothing
 * else. A leftover job has an interval too (how often it looks at the window), but that is not a
 * schedule to keep: turned into a job at set times with no time given, it would run every ten
 * minutes for good.
 */
export const keptInterval = (job: CronJob | null): number | null =>
  job && !job.cron && !job.leftover ? job.interval_minutes : null

/** What a job runs, from the column that says it. */
const jobKind = (job: CronJob): ScheduleKind =>
  job.agent ? kindOf(job.agent) : job.playbook ? 'playbook' : job.url ? 'url' : 'command'

/** The Model fields for a job's model: a listed one picked, else "Other…" with it typed in. */
const modelStart = (job: CronJob, options: AgentOptions | null) => {
  const fields: Record<string, unknown> = {
    model_claude: MODEL_DEFAULT,
    model_codex: MODEL_DEFAULT,
  }
  const kind = job.agent === 'claude' || job.agent === 'codex' ? job.agent : null
  if (!kind || !job.model) return fields
  const listed = (options?.[kind]?.models ?? []).some((m) => m.id === job.model)
  fields[`model_${kind}`] = listed ? job.model : MODEL_OTHER
  if (!listed) fields['model_other'] = job.model
  return fields
}

/** The data an edit starts from: the job as it is, each field where the wizard keeps it. */
export const cronEditStart = (
  job: CronJob,
  options: AgentOptions | null,
): Record<string, Record<string, unknown>> => {
  const s = CRON_STEPS
  return {
    [s.what]: { project_id: String(job.project_id), name: job.name, runs: jobKind(job) },
    [s.task]: {
      prompt: job.prompt ?? '',
      use_board: job.use_board,
      fallback: job.fallback_agent !== null,
      // the folded options open when the job uses one, so what it has is in sight
      more: job.model !== null || job.claude_agent !== null,
      ...modelStart(job, options),
      claude_agent: job.claude_agent ?? NO_AGENT,
      command: job.command ?? '',
      url: job.url ?? '',
      expect_status: job.expect_status,
      card_tags: job.card_tags,
      // open when the job has set one of them, so what it has is in sight
      job_more: job.timeout_minutes !== null || job.retries > 0 || job.overlap !== 'skip',
      timeout_command: job.url ? null : job.timeout_minutes,
      timeout_url: job.url ? job.timeout_minutes : null,
      retries: job.retries,
      overlap: job.overlap,
      playbook: job.playbook ?? '',
    },
    // an interval job has no time to show: empty keeps its interval
    [s.when]: {
      trigger: job.leftover ? 'leftover' : 'time',
      when: job.cron ?? '',
      timezone: job.timezone ?? SERVER_ZONE,
      random_until: randomUntil(job.cron, job.random_minutes),
      ...(job.leftover
        ? {
            leftover_window: job.leftover.window,
            leftover_left: String(job.leftover.left),
            leftover_within: String(job.leftover.within_minutes),
          }
        : LEFTOVER_START),
    },
  }
}

/** The fields that say what a job runs; a job runs one, so the others go when it changes. */
const RUN_FIELDS: readonly string[] = [
  'command',
  'ssh_host',
  'docker_image',
  'url',
  'expect_status',
  'playbook',
  'agent',
  'fallback_agent',
  'leftover',
  'prompt',
  'model',
  'claude_agent',
]

/**
 * The change as `PATCH /schedules/:id` takes it: only what differs from where the edit started,
 * so an untouched field (an interval, a model the form does not list) stays as it was. Another
 * kind clears the fields of the old one and sends its own; its name and its times are still sent
 * only when they are others. Empty when nothing changed.
 */
export const cronJobPatch = (start: Data, data: Data): Record<string, unknown> => {
  const before: Record<string, unknown> = cronJobBody(start).body
  const after: Record<string, unknown> = cronJobBody(data).body
  // no time picked: the job keeps running as it did (every few minutes)
  if (after['cron'] === '') delete after['cron']
  const kindChanged =
    kindOf(start[CRON_STEPS.what]?.['runs']) !== kindOf(data[CRON_STEPS.what]?.['runs'])
  const changed = Object.entries(after).filter(
    ([k, v]) =>
      (kindChanged && RUN_FIELDS.includes(k)) || JSON.stringify(v) !== JSON.stringify(before[k]),
  )
  const cleared = kindChanged ? RUN_FIELDS.map((k) => [k, null] as const) : []
  return Object.fromEntries([...cleared, ...changed])
}
