---
title: Data on disk
description: What lives in ~/.kammacron.
---

| Path           | What it holds                                                 |
| -------------- | ------------------------------------------------------------- |
| `db/`          | PGlite database (unless `DATABASE_URL` is set)                |
| `secrets.json` | API token and session secret; mode 600                        |
| `files/`       | Card images                                                   |
| `logs/`        | Server log; one `logs/runs/<id>.jsonl` per run                |
| `mcp/`         | MCP config given to each run                                  |
| `runs/`        | One folder per running run (card file, images); gone after it |

## How long it is kept

Housekeeping runs once a day and removes what is past its length, set under **Settings → Data** (7, 14, 30, 90 or 180 days, a year, or **Keep until I remove it**). **Clean now** runs it at once.

| Kind                  | Default  | What goes                                                             |
| --------------------- | -------- | --------------------------------------------------------------------- |
| Run logs              | 30 days  | Run events and its `.jsonl`                                           |
| Step output           | 90 days  | The end of each step's output                                         |
| Runs                  | 1 year   | Status, times, cost, summary (what Stats counts); a running one stays |
| Archive done cards    | 14 days  | Done this long: archived (off the board, restorable)                  |
| Remove archived cards | 180 days | The card with its comments and attachments; its runs stay             |
| Read alerts           | 30 days  | Alerts you have read                                                  |

Days count from when a card reached done (moving it back stops the clock) or was archived. Unreferenced images go too. An archived card that was never finished stays while a card on the board still waits on it.

Each kind is cleaned on its own. If one fails, the others still run, an alert says which one failed, and the calendar shows it as housekeeping's last result.

Projects, cron jobs, playbooks and settings are never removed on their own. You remove them in the web app: a cron job's **Remove** (turning it off keeps it), and a project's **Settings → Advanced → Remove project**, which asks for its name and takes its cards, runs, cron jobs and log files with it. No MCP tool removes anything; an agent can archive a card.
