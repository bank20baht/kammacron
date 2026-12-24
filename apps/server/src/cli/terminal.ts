import { Effect } from 'effect'
import { CARD_STATUSES } from '../db/schema'
import { commands } from './args'
import { loadBoard, renderBoard, type Board } from './cards'
import { choice, type Context } from './context'
import { clean } from './output'
import { usage } from './errors'

export const completion = (shell: string | undefined) => {
  const groups = new Map<string, string[]>()
  for (const key of commands.keys()) {
    const [group = '', sub] = key.split(' ')
    const items = groups.get(group) ?? []
    if (sub) items.push(sub)
    groups.set(group, items)
  }
  const root = [...groups.keys()].join(' ')
  const children = [...groups.entries()].filter(([, items]) => items.length)
  const target = choice(shell, ['bash', 'zsh', 'fish'] as const)
  if (target === 'fish')
    return [
      `complete -c kammacron -n '__fish_use_subcommand' -a '${root}'`,
      ...children.map(
        ([group, items]) =>
          `complete -c kammacron -n '__fish_seen_subcommand_from ${group}' -a '${items.join(' ')}'`,
      ),
    ].join('\n')
  const cases = children
    .map(([group, items]) => `    ${group}) choices='${items.join(' ')}' ;;`)
    .join('\n')
  const bash = target === 'bash'
  const select = bash ? '"${COMP_WORDS[1]}"' : '"${words[2]}"'
  return `_kammacron() {
  local choices='${root}'
  case ${select} in
${cases}
  esac
  ${bash ? 'COMPREPLY=( $(compgen -W "$choices" -- "${COMP_WORDS[COMP_CWORD]}") )' : 'compadd -- ${=choices}'}
}
${bash ? 'complete -F _kammacron kammacron' : 'compdef _kammacron kammacron'}`
}

const fit = (s: string, width: number) => {
  let out = ''
  let used = 0
  for (const symbol of clean(s)) {
    const n = Bun.stringWidth(symbol)
    if (used + n > width - 1) return out + '…' + ' '.repeat(Math.max(0, width - used - 1))
    out += symbol
    used += n
  }
  return out + ' '.repeat(Math.max(0, width - used))
}

type State = { column: number; row: number; details: boolean; quit: boolean }
const columns = (b: Board) =>
  CARD_STATUSES.map((status) => b.cards.filter((c) => c.status === status))
const clamp = (n: number, max: number) => Math.max(0, Math.min(n, max - 1))
const handleKey = (s: State, key: string) => {
  switch (key) {
    case 'q':
    case '\x03':
      s.quit = true
      break
    case 'h':
    case '\x1b[D':
      s.column = clamp(s.column - 1, 4)
      s.row = 0
      break
    case 'l':
    case '\x1b[C':
      s.column = clamp(s.column + 1, 4)
      s.row = 0
      break
    case 'k':
    case '\x1b[A':
      s.row = Math.max(0, s.row - 1)
      break
    case 'j':
    case '\x1b[B':
      s.row++
      break
    case '\r':
      s.details = !s.details
      break
    case '\x1b':
      s.details = false
      break
  }
}

export const frame = (board: Board, s: State, width: number, height: number) => {
  const cols = columns(board)
  const count = width < 76 ? 1 : 4
  const size = Math.floor((width - 1) / count)
  const visible = Math.max(1, height - 6)
  const first = Math.max(0, s.row - visible + 1)
  const lines = ['KAMMACRON   /   ' + board.project, '']
  for (let row = -1; row < visible; row++) {
    let line = ''
    for (let n = 0; n < count; n++) {
      const index = count === 1 ? s.column : n
      const col = cols[index] ?? []
      line += cell(col, s, index, row, first, size)
    }
    lines.push(line)
  }
  lines.push('', '← → column    ↑ ↓ card    Enter details    q quit')
  return lines.map((line) => fit(line, width - 1).trimEnd()).join('\n')
}
const paint = Effect.fn('terminal.paint')(function* (ctx: Context, s: State, b: Board) {
  const col = columns(b)[s.column] ?? []
  s.row = clamp(s.row, col.length)
  const item = col[s.row]
  const width = Math.max(10, process.stdout.columns)
  const height = process.stdout.rows
  if (!s.details || !item) return frame(b, s, width, height)
  const c = yield* ctx.request('get', 'cards/:id', { id: item.id })
  return [
    b.project + ' / #' + String(c.id) + ' ' + c.title,
    c.status + '  ' + c.tags.join(' '),
    '',
    ...c.body.split('\n'),
    c.review_reason ?? '',
    ...c.comments.map((m) => m.author + '  ' + m.body),
    '',
    'Enter to return   q quit',
  ]
    .slice(0, height - 1)
    .map((line) => fit(line, width - 1).trimEnd())
    .join('\n')
})
const watch = Effect.fn('terminal.watch')(function* (ctx: Context) {
  let last = ''
  for (;;) {
    const board = yield* loadBoard(ctx)
    const next = ctx.values.json ? JSON.stringify(board) : renderBoard(board)
    if (next !== last)
      console.log((process.stdout.isTTY && !ctx.values.json ? '\x1b[2J\x1b[H' : '') + next)
    last = next
    yield* Effect.sleep(1500)
  }
})
export const terminal = Effect.fn('terminal.run')(function* (ctx: Context) {
  if (ctx.values.watch) return yield* watch(ctx)
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    return usage('tui needs a terminal. Use board --watch in a pipe.')
  const state = { column: 0, row: 0, details: false, quit: false }
  const input = (chunk: Buffer) => {
    handleKey(state, chunk.toString())
  }
  const quit = () => {
    state.quit = true
  }
  process.on('SIGTERM', quit)
  process.on('SIGINT', quit)
  process.stdin.setRawMode(true)
  process.stdin.on('data', input)
  process.stdout.write('\x1b[?1049h\x1b[?25l')
  return yield* Effect.gen(function* () {
    let refresh = Date.now() + 2000
    let board = yield* loadBoard(ctx)
    let previous = ''
    while (!state.quit) {
      if (Date.now() >= refresh) {
        board = yield* loadBoard(ctx)
        refresh = Date.now() + 2000
      }
      const key = JSON.stringify([state, refresh, process.stdout.columns, process.stdout.rows])
      if (previous !== key)
        process.stdout.write('\x1b[2J\x1b[H' + (yield* paint(ctx, { ...state }, board)))
      state.row = clamp(state.row, columns(board)[state.column]?.length ?? 0)
      previous = key
      yield* Effect.sleep(70)
    }
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        process.stdin.off('data', input)
        process.stdin.setRawMode(false)
        process.stdin.pause()
        process.off('SIGINT', quit)
        process.off('SIGTERM', quit)
        process.stdout.write('\x1b[?25h\x1b[?1049l')
      }),
    ),
  )
})

const cell = (
  col: Board['cards'],
  s: State,
  index: number,
  row: number,
  first: number,
  size: number,
) => {
  const active = index === s.column
  const card = col[row + first]
  if (row === -1)
    return fit(
      (active ? '> ' : '  ') +
        String(CARD_STATUSES[index]).toUpperCase() +
        ' (' +
        String(col.length) +
        ')',
      size,
    )
  if (!card) return ' '.repeat(size)
  return fit(
    (active && row + first === s.row ? '› ' : '  ') + '#' + String(card.id) + ' ' + card.title,
    size,
  )
}
