/** The calendar page: what runs on its own and when, and the jobs on a timer. */
export const calendar = {
  heading: 'Calendar',
  description:
    'What runs on its own and when: worker rounds, schedules and housekeeping ahead (dashed), the runs that happened (solid).',
  show: 'Show',
  project: 'Project',
  layer: {
    worker: 'Worker rounds',
    schedule: 'Schedules',
    housekeeping: 'Housekeeping',
    runs: 'Runs',
  },
  loadFailed: 'The calendar did not load.',
  /** The server sends the newest 1,000 runs of a range and says when there were more. */
  runsTruncated:
    'This range has more than 1,000 runs: the newest 1,000 are shown. Pick a shorter range to see the earlier ones.',
  label: 'Cron calendar',
  jobs: 'Jobs',
  jobsSubtitle: 'Everything on a timer, and why a job that is off is off',
  noJobs: 'No jobs',
  column: {
    job: 'Job',
    project: 'Project',
    every: 'Runs',
    next: 'Next',
    last: 'Last',
    result: 'Last result',
    state: 'State',
  },
  job: { worker: 'Worker round', housekeeping: 'Housekeeping' },
  jobWithCommand: '{name} ({command})',
  frequentTitle: '{name} · {every}',
  runMeta: '{project} · run {id} · {status}',
  /** A frequent command's day, folded into one line: how many times it ran and how many failed. */
  day: {
    ran: '{name} · ran {count}',
    ranFailed: '{name} · ran {count}, {failed} failed',
  },
  commandMeta: '{project} · {status}',
  commandStatus: {
    running: 'running',
    succeeded: 'succeeded',
    failed: 'failed (exit {code})',
    timed_out: 'timed out',
    stopped: 'stopped',
    skipped: 'skipped',
    stale: 'cut short: the server stopped',
  },
  cron: {
    daily: 'daily at {time}',
    randomUntil: 'random, until {until}',
    randomWithin: 'random, within {minutes} min',
  },
  on: 'on',
  off: 'off: {reason}',
  every: {
    minutes: { one: 'every minute', other: 'every {count} min' },
    hours: { one: 'hourly', other: 'every {count} h' },
    days: { one: 'daily', other: 'every {count} days' },
  },
} as const
