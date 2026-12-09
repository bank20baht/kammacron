---
title: Cron jobs and the calendar
description: Run Claude, Codex, a command, a URL check or a playbook on a timer, and see everything that runs on its own in a calendar.
sticker: cron
---

## Cron jobs

A cron job runs in the project's directory as it is. It needs the project to have a directory and not be paused; the worker switch can be off. Add one with **Add cron job** on the **Cron jobs** page, with **New card ▾ → New cron job** on the board, or under **Schedules** in a project's settings. There are three steps:

1. **What**: the project (asked only on the board's all-projects view), the **name**, and who does it: Claude, Codex, a command, a URL check or a playbook. Claude and Codex show only when that CLI is on the worker's PATH or at `KAMMACRON_CLAUDE_BIN` / `KAMMACRON_CODEX_BIN`.
2. **The task**: the prompt (with **Use the Kanban board**), the command, the URL, or the playbook.
3. **When**: starts as weekdays at 09:00.

![How to add a cron job, in seven numbered steps: New card ▾ then New cron job, the name, who does it, the prompt, the model under More options, when, Add cron job](../../../assets/howto/2-cron.png)

### When

| Card              | What you set                                    | Saved as                           |
| ----------------- | ----------------------------------------------- | ---------------------------------- |
| Every few minutes | 5, 10, 15, 20 or 30 minutes                     | `*/15 * * * *`                     |
| Every hour        | the minute past the hour                        | `15 * * * *`                       |
| Days and time     | a time, and the days it runs (any of Mon … Sun) | `30 7 * * 2,4` (Tue and Thu 07:30) |
| Cron              | the five fields, one box each                   | as typed                           |

Every card saves a cron expression. Times are read on the server's clock, or on the **Time zone** you pick below the cards (`Asia/Bangkok`, `UTC`, …). When clocks change, a time that is skipped runs just after the change, and an hour that comes twice runs once.

**Cron** takes minute, hour, day of month, month and day of week. Each box takes `*`, numbers, ranges (`1-5`), lists (`2,4`) and steps (`*/10`); month and day names work too (`JAN`, `MON-FRI`). You can paste a whole expression, including `@hourly`, `@daily`, `@weekly` or `@monthly`. Day-of-week 0 and 7 are both Sunday. An expression that never comes (`0 0 31 2 *`) is refused.

### A random time

Below the cards, **Random time, until** makes the time a window. With **Days and time** at 09:00 and 13:00 here, the job runs once on each of its days, at a minute from 09:00 to 13:00 that is picked anew each time: a spot check nobody can time, or a job that should not always land on the same minute. A window may pass midnight (22:00 until 02:00). It needs one time a day to start from, so **Every few minutes** and **Every hour** do not take it.

The list and the calendar show the minute picked for the next run; later days are marked where their window opens. A job saved while its window is open runs in what is left of it.

Over the API the window is `random_minutes`, its length, and goes with any cron expression: `15 * * * *` with `"random_minutes": 30` runs once an hour, between :15 and :45. A window ends a minute before the expression's next time at the latest, so every time still has its one run.

### Before unused usage is lost

An agent job can run on its agent's usage instead of the clock: in the When step pick **Runs: Before unused usage is lost**, the **Window** (the 5-hour one, or the weekly one), how much must be **unspent** (20% to 70%) and how close the reset must be (30 minutes to 2 days). kammacron looks every 10 minutes and runs the job each time that holds, so it keeps going until less is left; a window that has reset waits for a new one to start with use. Point it at the board ("Take one auto-pilot card…") and the hour before a reset finishes cards with usage you pay for anyway.

The numbers are the ones under **Usage limits** below: Codex's come from its session files here, Claude's from kammacron's own last Claude run, so with only this job using Claude kammacron starts it once its last run left a window open. The list says when such a job runs (`before the 5-hour window resets with 30% unspent`) and, while it waits, why. Over the API it is `leftover`.

### What it runs

**Claude or Codex, with your prompt.** The agent runs once in the project directory. The run is on **Runs**, named after the cron job. Both agents reach the board through kammacron's MCP with a token limited to this project's cards.

With **Use the Kanban board** ticked, the prompt also gets the open `auto-pilot` cards (in To do, not a person's, waiting on nothing) and the rules for taking one: move it to doing, comment the result, then move it to done, or to review with the reason. A card a run left in doing goes back to To do. A card it held when it reached its usage limit goes back with a **handover** comment: what the run committed, what it left uncommitted, and the last thing it said, so the next run goes on from there instead of starting over.

- **Claude** runs as `claude -p` with the project's allowed commands, MCP servers and model (or the job's own). While Claude is not signed in or is out of usage, its cron jobs wait an hour, or until the used-up window resets.
- **Codex** runs as `codex exec --json` in a `workspace-write` sandbox that never stops to ask. Sign in once with `codex` on this machine, as the user kammacron runs as. While Codex is not signed in or a window is used up (its session files here say so, and when it resets), its cron jobs wait too.

**If it hits its usage limit, the other agent takes over** (shown when this machine has both). When the job's agent is waiting for its sign-in or a usage window, or its run ends at one, the other agent runs the same prompt at once, with its own default model; the prompt tells it whose job it is taking over and why. The list marks such a job **else codex** (or **else claude**). Over the API it is `fallback_agent`.

Under **More options**:

- **Agent** (Claude only): a Claude Code agent from the project's `.claude/agents/*.md`, your `~/.claude/agents/*.md`, or an enabled plugin (shown as `<plugin>:<name>`). On a name clash the project's agent wins. Your prompt is its task, and it keeps kammacron's MCP tools even if it names its `tools`. If the file is gone, the run fails.
- **Model**: **Default** takes the agent's `model`, else the project's, else Claude Code's; Codex uses its own. Codex's list is read from `~/.codex/models_cache.json`, so it appears once Codex has run here. **Other…** takes any full model name.

**A command**, such as tests or a backup, passes on exit 0. **A URL check** fetches a page with GET and passes on the **Status expected**, or on any status from 200 to 399 when that is empty.

Commands and URL checks run by themselves, apart from the worker's rounds: one does not wait for another, or for an agent that is working (up to 16 at once). Under **More options**:

- **Timeout**: a command is stopped after 30 minutes, a URL check after 30 seconds, unless you set another.
- **Retries**: how many more times to try before it counts as failed (0 to 5), with a longer wait each time.
- **If it is still going at its next time**: skip that time (the default), wait and start right after, or start a second one beside it.

On the first failure kammacron opens a card titled `<name> fails` with the output in a comment, and notifies you once (without the output). While it keeps failing, one comment on that card is kept up to date (`Still failing: 12 times in a row, last at …`) and the list shows **failing ×12**. When it passes again, the card gets a comment, moves to Done if nobody took it, and you are notified. To have agents work the card, set the job's **Tags of that card** to `auto-pilot`.

Each job in the list has **Run now**, **Stop** while it is going, and **History**: its last 100 times with how long each took, how often it passed, and what it printed. Output is kept as long as step output (**Settings → Data**).

**A playbook** of the project. Each time, kammacron opens a card titled with the job's name and the time, tagged `playbook:<name>`, and the worker runs it right after (when the project's worker is on). While the last such card is still open, for example failed and waiting in Review, no new one is opened.

### Usage limits

The top of the Cron jobs page shows, per agent on this machine, how much of its usage windows is spent, a mark for an even pace, and when each window resets. Claude's 5-hour and 7-day windows come from kammacron's last Claude run, which the card names. Codex's 7-day window comes from its session files here, so your own sessions count.

## The calendar

![The calendar's month: worker rounds, schedules and housekeeping ahead (dashed), runs behind (solid)](../../../assets/calendar.png)

**Calendar** shows each project's worker round, cron jobs and the daily housekeeping ahead as dashed marks (a job more frequent than every two hours is one line a day), and past runs as solid blocks coloured by result. It has day, week and month views and filters by layer or project.

![How to read the calendar, in six numbered steps: open Calendar, pick what it shows, move between days, switch Day, Week or Month, open a run from its block, and the list of jobs below](../../../assets/howto/3-calendar.png)

A table below lists every job with its schedule, next and last run, last result, and why it is off (`schedule off`, `paused: …`, `all work paused`).

Housekeeping applies the lengths under **Settings → Data** (see [how long it is kept](/reference/data/#how-long-it-is-kept)) and removes files no card uses.
