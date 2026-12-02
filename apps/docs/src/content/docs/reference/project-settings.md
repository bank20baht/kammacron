---
title: Project settings
description: Every setting of a project, with its default.
---

Under **Settings → Projects → (a project)**.

## General

| Setting                          | Default | What it does                                                    |
| -------------------------------- | ------- | --------------------------------------------------------------- |
| Name                             |         | Shown on the board                                              |
| Run this project on its schedule | off     | Its rounds take `auto-pilot` cards (cron jobs run without it)   |
| Directory                        | empty   | Where runs happen (git or not). Empty: a board without a worker |

**Check the directory** reports whether it exists, its git branch, and which of `CLAUDE.md`, `.claude/CLAUDE.md` and `.claude-worker/prompt.md` it found.

## Playbook

One Claude step by default. Step options are in [playbooks](/guides/playbook/).

## Worker and limits

| Setting               | Default       | What it does                                                    |
| --------------------- | ------------- | --------------------------------------------------------------- |
| Mode                  | autopilot     | `autopilot` decides reversible things; `watch` asks when unsure |
| Check every (minutes) | 30            | How often the project's round runs                              |
| Cards per round       | 3             | Cards run one after another in a round                          |
| Max turns per card    | 60            | `--max-turns` for steps that set none                           |
| Model                 | Claude Code's | `--model` for steps that set none                               |

## Permissions

| Setting                                    | Default | What it does                                                                           |
| ------------------------------------------ | ------- | -------------------------------------------------------------------------------------- |
| Allowed Bash commands                      | none    | More `Bash(…)` patterns, such as `Bash(bun run test:*)`                                |
| WebSearch and WebFetch                     | off     | Allows `WebSearch` and `WebFetch`                                                      |
| MCP servers from the directory's .mcp.json | none    | Servers a Claude step may use; one whose definition changed waits until you save again |

## Advanced

| Setting                | Default | What it does                               |
| ---------------------- | ------- | ------------------------------------------ |
| Extra rules for Claude | empty   | Appended to the rules of every Claude step |

**Schedules** lists and adds the project's cron jobs, as the **Cron jobs** page does (see [cron jobs and the calendar](/guides/schedules/)).
