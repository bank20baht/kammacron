import { t } from '../core/i18n/i18n.service'
import { cronJobBody, cronWizard } from './cron-wizard'
import { scheduleKinds, type AgentOptions } from './forms'
import { runsWhat } from './schedule'

describe('schedule', () => {
  it('says what a schedule runs in one line', () => {
    const base = { command: null, playbook: null, agent: null, prompt: null }
    expect(runsWhat({ ...base, command: 'bun test' })).toBe('bun test')
    expect(runsWhat({ ...base, playbook: 'deploy' })).toBe('playbook:deploy')
    expect(runsWhat({ ...base, agent: 'codex', prompt: 'Take one card\nthen more' })).toBe(
      'codex: Take one card',
    )
  })

  it('offers Claude and Codex only when this machine has them', () => {
    const models = [{ id: 'm', label: 'M', description: '' }]
    const both: AgentOptions = { claude: { agents: [], models }, codex: { models } }
    expect(scheduleKinds(both)).toEqual(['claude', 'codex', 'command', 'url', 'playbook'])
    expect(scheduleKinds({ claude: null, codex: { models } })).toEqual([
      'codex',
      'command',
      'url',
      'playbook',
    ])
    expect(scheduleKinds({ claude: null, codex: null })).toEqual(['command', 'url', 'playbook'])
  })

  it("folds Claude's agent and model away, and offers them only when there are some", () => {
    const models = [{ id: 'haiku', label: 'Haiku', description: '' }]
    const wizard = (agents: { name: string; description: string; source: 'project' }[]) =>
      cronWizard(t, {
        projects: null,
        playbooks: [],
        options: { claude: { agents, models }, codex: null },
      })
    const keys = (w: ReturnType<typeof wizard>, form: number) =>
      w.forms[form]?.fields.map((f) => f.key) ?? []
    const none = wizard([])
    expect(none.forms.map((f) => [f.form_name, f.label])).toEqual([
      ['what', 'What'],
      ['task', 'The task'],
      ['when', 'When'],
    ])
    expect(keys(none, 0)).toEqual(['project_id', 'name', 'runs'])
    expect(keys(none, 2)).toEqual([
      'trigger',
      'leftover_window',
      'leftover_left',
      'leftover_within',
      'when',
      'random_until',
      'timezone',
    ])
    expect(keys(none, 1)).not.toContain('claude_agent')
    expect(keys(none, 1)).toContain('model_claude')
    expect(keys(none, 1)).not.toContain('model_codex')
    const one = wizard([{ name: 'rev', description: 'Reviews', source: 'project' }])
    expect(keys(one, 1)).toContain('claude_agent')
    // folded until "More options" is on
    expect(one.rules.find((r) => r.id === 'agent')?.when).toMatchObject({
      and: [{ field: 'task.more', op: 'eq', value: true }, {}],
    })
  })

  it('asks for the project only when there is more than one', () => {
    const two = [
      { id: 1, name: 'A' },
      { id: 2, name: 'B' },
    ]
    const keys = cronWizard(t, {
      projects: two,
      playbooks: [],
      options: { claude: null, codex: null },
    }).forms[0]?.fields.map((f) => f.key)
    expect(keys).toEqual(['project_id', 'name', 'runs'])
  })

  it('turns the steps into the API body, with the model only when asked', () => {
    const data = {
      what: { project_id: '2', name: 'Find bugs', runs: 'claude' },
      task: {
        prompt: 'Find bugs\nthen file cards',
        use_board: true,
        more: false,
        model_claude: 'haiku',
      },
      when: { when: '0 9 * * 1-5' },
    }
    expect(cronJobBody(data)).toEqual({
      project: '2',
      body: {
        name: 'Find bugs',
        cron: '0 9 * * 1-5',
        random_minutes: 0,
        timezone: null,
        agent: 'claude',
        prompt: 'Find bugs\nthen file cards',
        use_board: true,
        fallback_agent: null,
        leftover: null,
        model: null,
        claude_agent: null,
      },
    })
    const more = { ...data, task: { ...data.task, more: true } }
    expect(cronJobBody(more)).toMatchObject({ project: '2', body: { model: 'haiku' } })
  })
})
