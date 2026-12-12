export class CliError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message)
  }
}
export const usage = (message: string): never => {
  throw new CliError(2, message)
}
export const failure = (error: unknown): never => {
  const code = error instanceof CliError ? error.code : 1
  const message = error instanceof Error ? error.message : String(error)
  console.error(Bun.argv.includes('--json') ? JSON.stringify({ error: message, code }) : message)
  process.exit(code)
}
