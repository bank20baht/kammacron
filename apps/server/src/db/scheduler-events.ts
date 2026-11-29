import type { PgListener } from '@20baht/live/pg'

const CHANNEL = 'kammacron_scheduler'

/** Invalidate the scheduler on commit when timing or eligibility changes. */
export const schedulerTriggers = `
CREATE OR REPLACE FUNCTION kammacron_wake_scheduler() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('${CHANNEL}', '');
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER kammacron_scheduler_rows
AFTER INSERT OR DELETE ON projects
FOR EACH ROW EXECUTE FUNCTION kammacron_wake_scheduler();

CREATE OR REPLACE TRIGGER kammacron_scheduler_update
AFTER UPDATE OF worker_enabled, archived, paused_reason, repo_path, next_run_at ON projects
FOR EACH ROW WHEN (
  (OLD.worker_enabled, OLD.archived, OLD.paused_reason, OLD.repo_path, OLD.next_run_at)
  IS DISTINCT FROM
  (NEW.worker_enabled, NEW.archived, NEW.paused_reason, NEW.repo_path, NEW.next_run_at)
)
EXECUTE FUNCTION kammacron_wake_scheduler();

CREATE OR REPLACE TRIGGER kammacron_scheduler_rows
AFTER INSERT OR DELETE ON schedules
FOR EACH ROW EXECUTE FUNCTION kammacron_wake_scheduler();

CREATE OR REPLACE TRIGGER kammacron_scheduler_update
AFTER UPDATE OF enabled, project_id, next_run_at ON schedules
FOR EACH ROW WHEN (
  (OLD.enabled, OLD.project_id, OLD.next_run_at)
  IS DISTINCT FROM (NEW.enabled, NEW.project_id, NEW.next_run_at)
)
EXECUTE FUNCTION kammacron_wake_scheduler();

CREATE OR REPLACE TRIGGER kammacron_scheduler_update
AFTER UPDATE OF paused, concurrency ON settings
FOR EACH ROW WHEN (
  (OLD.paused, OLD.concurrency) IS DISTINCT FROM (NEW.paused, NEW.concurrency)
)
EXECUTE FUNCTION kammacron_wake_scheduler();
`

export const schedulerEvents = (listener: PgListener) => (wake: () => void) => {
  let stopped = false
  let retry: ReturnType<typeof setTimeout> | undefined
  let unsubscribe: (() => unknown) | undefined

  const connect = async () => {
    try {
      // Read again when LISTEN is first ready or reconnects. Changes may have been missed.
      unsubscribe = await listener.listen(CHANNEL, wake, wake)
    } catch (error) {
      if (stopped) return
      console.error('kammacron: could not listen for scheduler changes:', error)
      retry = setTimeout(() => {
        pending = connect()
      }, 30_000)
    }
  }
  let pending = connect()

  return async () => {
    stopped = true
    if (retry) clearTimeout(retry)
    await pending
    await unsubscribe?.()
  }
}
