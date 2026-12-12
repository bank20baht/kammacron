import { parseArgs } from 'node:util'
import { CliError, usage } from './errors'

const flag = { type: 'boolean' } as const
const text = { type: 'string' } as const
const options = {
  help: { ...flag, short: 'h' },
  'no-color': flag,
  quiet: { ...flag, short: 'q' },
  json: flag,
  'data-dir': text,
  project: text,
  path: text,
  tag: { ...text, multiple: true },
  owner: text,
  body: text,
  priority: text,
  reason: text,
  by: text,
  status: text,
  blocked: flag,
  archived: flag,
  failed: flag,
  limit: text,
  yes: flag,
  'dry-run': flag,
  'stop-running': flag,
  all: flag,
  watch: flag,
  follow: flag,
  ssh: text,
  docker: text,
  local: flag,
  cron: text,
  every: text,
  timezone: text,
  command: text,
  agent: text,
  prompt: text,
  'use-board': flag,
  url: text,
  playbook: text,
  retries: text,
  timeout: text,
  overlap: text,
  'on-failure': text,
  'request-key': text,
  'create-card': text,
  duplicate: text,
  file: text,
  missed: text,
  backoff: text,
  'suspend-after': text,
  'notify-after': text,
  'job-limit': text,
  port: text,
  host: text,
  'no-worker': flag,
} as const

// The same signatures power help, validation and shell completion.
const output = ' --json --quiet'
const project = ' --project SLUG' + output
const change = ' --dry-run' + project
const resource = '<id>' + output
const scheduleOptions =
  ' --cron EXPR --every DURATION --timezone ZONE --command CMD --agent NAME --prompt TEXT --use-board --url URL --playbook NAME --retries N --timeout DURATION --overlap POLICY --on-failure create-card --tag TAG --create-card TITLE --body TEXT --owner OWNER --duplicate POLICY --missed POLICY --backoff MODE --suspend-after N --notify-after N --ssh HOST --docker IMAGE --local'
export const commands = new Map(
  Object.entries({
    'hook create': '<provider> --project SLUG --json',
    'hook disable': '--project SLUG --json',
    'card link': '<id> <merge-url> --json',
    'rule set': '<event> <tag-or-job-or-off> --project SLUG --json',
    validate: '--file FILE --json',
    plan: '--file FILE --json --project SLUG',
    apply: '--file FILE --json --project SLUG --dry-run',
    export: '--project SLUG --json',
    'worker configure': '--job-limit N' + project,
    init: '[slug] --path DIR' + output,
    'project add': '<slug> --path DIR --dry-run' + output,
    'project list': '--archived' + output,
    'project show': '[slug]' + project,
    'project use': '<slug>' + output,
    'project archive': '<slug> --yes --dry-run' + output,
    'card add':
      '<title> --tag TAG --body TEXT --priority N --owner OWNER --request-key KEY' + change,
    'card list': '--tag TAG --status STATUS --blocked --archived' + project,
    'card show': resource,
    'card comment': '<id> <text> --request-key KEY' + output,
    'card move': '<id> <status> --reason TEXT' + output,
    'card done': resource,
    'card approve': resource,
    'card archive': resource,
    'card assign': '<id> <owner>' + output,
    'card tag': '<id> <tag>' + output,
    'card block': '<id> --by ID' + output,
    'card unblock': '<id> --by ID' + output,
    'card send-back': '<id> <comment>' + output,
    board: '--watch' + project,
    tui: '--project SLUG',
    completion: '<shell>',
    'cron list': project,
    'cron add': '<name>' + scheduleOptions + change,
    'cron edit': '<id>' + scheduleOptions + ' --dry-run' + output,
    'cron show': resource,
    'cron run': resource,
    'cron stop': resource,
    'cron disable': resource,
    'cron enable': resource,
    'cron history': '<id> --limit N' + output,
    'cron explain': '<expression> --timezone ZONE --limit N --json',
    'run list': '--failed --limit N' + project,
    'run show': resource,
    'run stop': resource,
    'run logs': resource + ' --follow',
    'run retry': resource,
    'worker status': output,
    'worker limits': output,
    'worker pause': '--stop-running' + output,
    'worker resume': output,
    'worker run-now': project,
    'worker enable': project,
    'worker disable': project,
    stop: '[id] --all' + output,
    doctor: output,
    start: '--port N --host HOST --no-worker',
    setup: '--port N',
    'install-service': '--port N',
    'uninstall-service': '',
    open: '',
    token: '',
    update: '',
    version: '--json',
    status: '--json --quiet',
    pause: '--stop-running' + output,
    resume: '--json --quiet',
  }),
)
const read = (args: string[]) => parseArgs({ args, options, allowPositionals: true })

export const parse = (args: string[]) => {
  const { values, positionals } = (() => {
    try {
      return read(args)
    } catch (e) {
      throw new CliError(2, e instanceof Error ? e.message : String(e))
    }
  })()
  const [group = '', action = '', ...rest] = positionals
  const pair = group + ' ' + action
  const key = commands.has(pair) ? pair : group
  const signature = commands.get(key)
  const operands = key === pair ? rest : positionals.slice(1)
  const help = values.help === true || !group || group === 'help'
  if (!help) {
    if (signature === undefined)
      return usage('Unknown command ' + pair.trim() + ' (try kammacron --help)')
    validate(key, signature, operands, values)
  }
  if (values['no-color']) process.env['NO_COLOR'] = '1'
  return {
    values,
    key: help ? 'help' : key,
    topic: group === 'help' ? action : key,
    args: operands,
  }
}
export type Args = ReturnType<typeof parse>
export const helpFor = (topic: string) =>
  [...commands]
    .filter(([key]) => key === topic || key.startsWith(topic + ' '))
    .map(([key, sig]) => '  kammacron ' + key + ' ' + sig)
    .join('\n')

const validate = (
  key: string,
  signature: string,
  operands: string[],
  values: ReturnType<typeof read>['values'],
) => {
  const words = signature.split(' ')
  const required = words.filter((x) => x.startsWith('<')).length
  const optional = words.filter((x) => x.startsWith('[')).length
  if (operands.length < required || operands.length > required + optional)
    return usage('Usage: kammacron ' + key + ' ' + signature)
  for (const name of Object.keys(values)) {
    if (!['data-dir', 'no-color'].includes(name) && !words.includes('--' + name))
      return usage('Unexpected option --' + name + ' for ' + key)
  }
  if (
    values.port !== undefined &&
    (!/^\d+$/.test(values.port) ||
      Number(values.port) > 65535 ||
      (Number(values.port) === 0 && key !== 'start'))
  )
    return usage('Expected a valid TCP port')
  if (values.json && values.quiet) return usage('Choose either --quiet or --json')
}
