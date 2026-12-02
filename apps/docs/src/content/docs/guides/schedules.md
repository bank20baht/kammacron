---
title: Cron jobs and the calendar
description: Run Claude, Codex, a command or a playbook on a timer, and see everything that runs on its own in a calendar.
sticker: cron
---

## Cron jobs

A cron job runs in the project's directory as it is. It needs the project to have a directory and not be paused; the worker switch can be off. Add one with **Add cron job** on the **Cron jobs** page, with **New card ▾ → New cron job** on the board, or under **Schedules** in a project's settings. There are three steps:

1. **What**: the project (asked only on the board's all-projects view), the **name**, and who does it: Claude, Codex, a command or a playbook. Claude and Codex show only when that CLI is on the worker's PATH or at `KAMMACRON_CLAUDE_BIN` / `KAMMACRON_CODEX_BIN`.
2. **The task**: the prompt (with **Use the Kanban board**), the command, or the playbook.
3. **When**: starts as weekdays at 09:00.

![How to add a cron job, in seven numbered steps: New card ▾ then New cron job, the name, who does it, the prompt, the model under More options, when, Add cron job](../../../assets/howto/2-cron.png)

### When

| Card              | What you set                                    | Saved as                           |
| ----------------- | ----------------------------------------------- | ---------------------------------- |
| Every few minutes | 5, 10, 15, 20 or 30 minutes                     | `*/15 * * * *`                     |
| Every hour        | the minute past the hour                        | `15 * * * *`                       |
| Days and time     | a time, and the days it runs (any of Mon … Sun) | `30 7 * * 2,4` (Tue and Thu 07:30) |
| Cron              | the five fields, one box each                   | as typed                           |

Every card saves a cron expression. Times are the server's local time.

**Cron** takes minute, hour, day of month, month and day of week. Each box takes `*`, numbers, ranges (`1-5`), lists (`2,4`) and steps (`*/10`). You can paste a whole expression, including `@hourly`, `@daily`, `@weekly` or `@monthly`. Day-of-week 0 and 7 are both Sunday. An expression that never comes (`0 0 31 2 *`) is refused.

### What it runs

**Claude or Codex, with your prompt.** The agent runs once in the project directory. The run is on **Runs**, named after the cron job. Both agents reach the board through kammacron's MCP with a token limited to this project's cards.

With **Use the Kanban board** ticked, the prompt also gets the open `auto-pilot` cards (in To do, not a person's, waiting on nothing) and the rules for taking one: move it to doing, comment the result, then move it to done, or to review with the reason. A card a run left in doing goes back to To do.

- **Claude** runs as `claude -p` with the project's allowed commands, MCP servers and model (or the job's own). While Claude is not signed in or is out of usage, its cron jobs wait an hour.
- **Codex** runs as `codex exec --json` in a `workspace-write` sandbox that never stops to ask. Sign in once with `codex` on this machine, as the user kammacron runs as.

Under **More options**:

- **Agent** (Claude only): a Claude Code agent from the project's `.claude/agents/*.md`, your `~/.claude/agents/*.md`, or an enabled plugin (shown as `<plugin>:<name>`). On a name clash the project's agent wins. Your prompt is its task, and it keeps kammacron's MCP tools even if it names its `tools`. If the file is gone, the run fails.
- **Model**: **Default** takes the agent's `model`, else the project's, else Claude Code's; Codex uses its own. Codex's list is read from `~/.codex/models_cache.json`, so it appears once Codex has run here. **Other…** takes any full model name.

**A command**, such as a health check (`curl -fsS --max-time 10 https://example.com/health`), tests or a backup, passes on exit 0. On failure kammacron opens a card titled `<name> fails` with the output in a comment, and notifies you once (without the output). While that card is open, later failures comment on it. To have agents work it, set the job's **Tags of that card** to `auto-pilot`.

**A playbook** of the project. Each time, kammacron opens a card titled with the job's name and the time, tagged `playbook:<name>`, and the worker runs it right after (when the project's worker is on). While the last such card is still open, for example failed and waiting in Review, no new one is opened.

### Usage limits

The top of the Cron jobs page shows, per agent on this machine, how much of its usage windows is spent, a mark for an even pace, and when each window resets. Claude's 5-hour and 7-day windows come from kammacron's last Claude run, which the card names. Codex's 7-day window comes from its session files here, so your own sessions count.

## The calendar

![The calendar's month: worker rounds, schedules and housekeeping ahead (dashed), runs behind (solid)](../../../assets/calendar.png)

**Calendar** shows each project's worker round, cron jobs and the daily housekeeping ahead as dashed marks (a job more frequent than every two hours is one line a day), and past runs as solid blocks coloured by result. It has day, week and month views and filters by layer or project.

![How to read the calendar, in six numbered steps: open Calendar, pick what it shows, move between days, switch Day, Week or Month, open a run from its block, and the list of jobs below](../../../assets/howto/3-calendar.png)

A table below lists every job with its schedule, next and last run, last result, and why it is off (`schedule off`, `paused: …`, `all work paused`).

Housekeeping applies the lengths under **Settings → Data** (see [how long it is kept](/reference/data/#how-long-it-is-kept)) and removes files no card uses.
