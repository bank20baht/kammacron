import type { Args } from './args'

export type Output = Pick<Args['values'], 'json' | 'quiet'>
export const clean = (text: string) => Bun.stripANSI(text).replace(/\p{Cc}/gu, ' ')
export const table = (rows: readonly (readonly (string | number | null)[])[]) => {
  const cells = rows.map((row) => row.map((v) => clean(String(v ?? '–'))))
  const widths =
    cells[0]?.map((_, i) =>
      cells.reduce((n, row) => Math.max(n, Bun.stringWidth(row[i] ?? '')), 0),
    ) ?? []
  return cells
    .map((row) =>
      row
        .map((v, i) => v + ' '.repeat(Math.max(0, (widths[i] ?? 0) - Bun.stringWidth(v))))
        .join('  ')
        .trimEnd(),
    )
    .join('\n')
}
export const print = (opts: Output, data: unknown, human?: string, quiet?: string | number) => {
  if (opts.json) console.log(JSON.stringify(data))
  else if (opts.quiet) {
    if (quiet !== undefined) console.log(quiet)
  } else console.log(human ?? JSON.stringify(data, null, 2))
}
