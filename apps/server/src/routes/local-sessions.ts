import { Elysia, t } from 'elysia'

import type { AppContext } from '../context'
import { runService } from '../effect/run'
import { localSessionService } from '../services/local-sessions'
import { oneOf } from './params'

/**
 * The Claude Code and Codex sessions open on this machine, and Stop for them. The person's only:
 * none of these is an MCP tool, so an agent can neither list the others nor end one.
 */
export const localSessionRoutes = (ctx: AppContext) => {
  /** The kammacron run a process belongs to, by the step's process it has going. */
  const runOf = (pid: number) => {
    for (const [runId, handle] of ctx.worker.handles) if (handle.pid === pid) return runId
    return null
  }
  const stopRun = (id: number) => ctx.scheduler?.stopRun(id) ?? false

  return new Elysia()
    .get('/local-sessions', () => runService(localSessionService.list(runOf)), {
      detail: {
        operationId: 'list_local_sessions',
        summary:
          'The Claude Code and Codex sessions open on this machine: working or idle, the tokens of the last minutes, how each pays',
      },
    })
    .post(
      '/local-sessions/stop',
      ({ body }) => runService(localSessionService.stop(runOf, stopRun, body)),
      {
        body: t.Object({
          agent: oneOf(['claude', 'codex'] as const),
          id: t.String({ minLength: 1 }),
        }),
        detail: {
          operationId: 'stop_local_session',
          summary: "End a session's process (its conversation is kept; resume takes it up again)",
        },
      },
    )
    .post(
      '/local-sessions/stop-working',
      () => runService(localSessionService.stopWorking(runOf, stopRun)),
      {
        detail: {
          operationId: 'stop_working_local_sessions',
          summary: 'End every session that is working or in a command, kammacron runs included',
        },
      },
    )
}
