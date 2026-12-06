const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
const EVERY_MS = 80
/** Back to the line's start, and the line wiped. */
const WIPE = '\r\u001B[2K'

type Stream = { isTTY?: boolean; write: (text: string) => unknown }

/**
 * Shows that `work` is going: a turning mark and `text` on one line, wiped when the work ends
 * (or throws), so what is said next starts on a clean line. Only for a person at a terminal: into
 * a pipe or a log it writes nothing. NO_COLOR keeps it but without colour.
 */
export const spin = async <T>(
  text: string,
  work: () => Promise<T>,
  stream: Stream = process.stdout,
): Promise<T> => {
  if (!stream.isTTY) return work()
  const color = !process.env['NO_COLOR']
  let at = 0
  const draw = () => {
    const mark = FRAMES[at++ % FRAMES.length] ?? ''
    stream.write(`${WIPE}${color ? `\u001B[38;5;209m${mark}\u001B[0m` : mark} ${text}`)
  }
  draw()
  const timer = setInterval(draw, EVERY_MS)
  try {
    return await work()
  } finally {
    clearInterval(timer)
    stream.write(WIPE)
  }
}
