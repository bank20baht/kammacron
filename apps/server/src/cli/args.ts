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
  port: text,
  host: text,
  'no-worker': flag,
} as const

// The same signatures power help, validation and shell completion.
export const commands = new Map(
  Object.entries({
    start: '--port N --host HOST --no-worker',
    setup: '--port N',
    'install-service': '--port N',
    'uninstall-service': '',
    open: '',
    token: '',
    update: '',
    version: '--json',
    status: '--json --quiet',
    pause: '--json --quiet',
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
  if (values.json && values.quiet) return usage('Choose either --quiet or --json')
}
