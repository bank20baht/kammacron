---
title: Cron jobs and the calendar
description: Schedule a command, URL check, agent or playbook and check its result.
sticker: cron
---

Open **Cron jobs**, pick a [project with a folder](/start/first-steps/) and click **Add cron job**. Make sure the project is active.

1. **What** — Name the job and choose **Who does it**.
2. **The task** — Fill in the details below.
3. **When** — Choose a time and zone. Click **Add cron job**, then **Run now** to test it.

| Who does it                   | What to enter                  | Where to check |
| ----------------------------- | ------------------------------ | -------------- |
| Command                       | A shell command such as `pwd`  | History        |
| URL check                     | A URL and optional HTTP status | History        |
| [Claude or Codex](#agent)     | A prompt                       | Runs           |
| [Playbook](/guides/playbook/) | A saved playbook               | Board and Runs |

Only playbooks need the [project worker](/guides/worker/) to process their cards. A scheduled playbook creates a card tagged `playbook:<name>` and skips new cards while the last one is open.

<details>
<summary>See the form and other ways to open it</summary>

Use **New card ▾ → New cron job** on the board or **Schedules** in project settings.

![Choose a name, agent, prompt, model and schedule](../../../assets/howto/2-cron.png)

</details>

## Choose a time

Times follow the server clock unless you set **Time zone**, for example `Asia/Bangkok`. New jobs default to weekdays at 09:00.

| When              | Example                          | Cron           |
| ----------------- | -------------------------------- | -------------- |
| Every few minutes | Every 15 minutes                 | `*/15 * * * *` |
| Every hour        | 15 minutes past                  | `15 * * * *`   |
| Days and time     | Tue and Thu at 07:30             | `30 7 * * 2,4` |
| Cron              | First day of each month at 09:00 | `0 9 1 * *`    |

<details>
<summary>Cron syntax and clock changes</summary>

Enter minute, hour, day of month, month and day of week. Use `*`, numbers, ranges (`1-5`), lists (`2,4`), steps (`*/10`) or names (`JAN`, `MON-FRI`). Sunday is 0 or 7.

Paste a whole expression or `@hourly`, `@daily`, `@weekly` or `@monthly`. Impossible dates are rejected.

- **Both day fields set** — The job runs on a day that matches either one: `0 9 13 * 5` is the 13th and every Friday. A field that starts with `*` (as `*/2`) does not count as set, so `0 9 */2 * 1` is Mondays on odd days of the month.
- **Clocks going forward** — A skipped time runs just after the change.
- **Clocks going back** — A job at a fixed time (`30 1 * * *`) runs once, the first time the clock reads it. A job with `*` in its minute or hour (`*/15 * * * *`) keeps running through the repeated hour.

</details>

<details>
<summary>Pick a random time in a window</summary>

Set **Days and time** to 09:00 and **Random time, until** to 13:00. The job runs once per selected day at a random minute in that window. You can span midnight. The form requires one start time per day.

The calendar shows the next chosen minute, then later windows at their start. Saving mid-window uses the time left. The API takes `random_minutes` with any cron expression and caps the window before the next occurrence.

</details>

## Commands and URL checks

Commands pass on exit code 0. A URL check sends a GET request and accepts status 200–399 unless you set **Status expected**. A URL check needs no project folder.

A command ends when its shell exits. Anything it left running in the background (`server &`) keeps running, and a line under the output says so. The timeout stops the shell, not what it started in the background.

By default, the first failure opens a card with the output and sends a [notification](/guides/notifications/). Later failures update that card. When the job passes again, unclaimed cards move to **Done**. Set **Tags of that card** to `auto-pilot` to let agents take it.

<details>
<summary>Timeout, retries and overlapping runs</summary>

Under **More options**, set a timeout (defaults to 30 minutes for commands and 30 seconds for URLs) and 0–5 retries. If the previous run is still active, skip the next one (default), queue it or run both at once.

Use **History** for up to 100 recent results. **Stop** ends a running check. **Turn off** disables future runs. A job you turn on again waits for its next time and does not catch up.

A result keeps the name and type the job had when it ran. If you change what a job runs while it is running, that run stays in **History** but does not count for the changed job: it opens no card and does not suspend it.

</details>

## Agent

1. Run `claude` or `codex` and sign in as the user running kammacron.
2. [Create a card](/guides/board/) in **To do** with **Owner → Auto pilot**. Give it a clear goal, such as “Summarize the README in a comment. Leave files unchanged.”
3. Add a job for **Claude** or **Codex**, check **Use the Kanban board** and paste this prompt.

```text
Take one auto-pilot card. Write the result on the card.
Move it to Done, or to Review with a reason if blocked.
```

Save the schedule and click **Run now**. Check **Runs** and the card comments. Scheduled agents already have [MCP access](/guides/mcp/) to this project's cards. The checkbox adds eligible cards and instructions to the prompt.

<details>
<summary>Missing agent or model</summary>

Check the worker's `PATH`, `KAMMACRON_CLAUDE_BIN` or `KAMMACRON_CODEX_BIN`. Claude uses `claude -p` with [project permissions](/guides/permissions/). Codex uses `codex exec --json` with `workspace-write` and no approval prompts.

- **More options → Agent** selects a Claude agent from the project's `.claude/agents/`, your `~/.claude/agents/` or an enabled plugin. Project names take precedence. Removing the selected agent breaks the job.
- **Model** defaults to the agent's model, then the project's, then Claude Code's. Codex uses its own default and reads `~/.codex/models_cache.json` after its first run. Choose **Other…** for a custom model name.

</details>

<details>
<summary>Usage limits, handover and fallback</summary>

**Cron jobs** shows usage and reset times from the latest Claude run and local Codex sessions. Sign-in problems and exhausted limits put jobs on hold. Unfinished cards go back to **To do**. At a usage limit, a handover comment records commits, pending edits and the last message.

With both agents installed, enable the option for the other agent to take over (`fallback_agent`). If available, it runs the same prompt using its own default model.

</details>

<details>
<summary>Run before unused usage expires</summary>

Under **When**, choose **Before unused usage is lost** (`leftover`). Select the 5-hour or weekly window, remaining quota (20–70%) and time to reset (30 minutes to 2 days). The job can run **every 10 minutes** while all conditions hold. It waits for usage data from an active window.

</details>

## Calendar

Choose day, week or month and filter by project. Dashed marks show upcoming jobs, worker rounds and daily [cleanup](/reference/data/). Solid blocks open past runs. Check the table below for the next run, last result or reason a job is paused. A range with more than 1,000 runs shows the newest 1,000 and says so.

![Calendar filters, views, runs and schedule list](../../../assets/howto/3-calendar.png)

For recurring cards and more scheduling options, see the [CLI](/reference/cli/#schedules-and-executions).
