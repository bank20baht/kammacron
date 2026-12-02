---
title: Sessions on this machine
description: Every Claude Code and Codex session open on the machine, which are spending tokens, which look stuck, and Stop.
sticker: metrics
---

**Sessions** lists every Claude Code and Codex session open on this machine, whoever started it, and refreshes every few seconds. Each session shows:

- **Working** (a turn is running, so tokens are spent), **In a command** (it waits on a command and keeps spending once it ends) or **Idle**.
- The tokens it wrote and read in the last 5 minutes and the last hour.
- How it pays, read from the process's environment: **Subscription** (counts against the plan's limits), **API key** (billed by the token) or **Cloud provider** (Bedrock, Vertex, Foundry). Codex shows its sign-in.
- **May be stuck**: working or in a command, with nothing written for 15 minutes.
- **kammacron run #12**: one of kammacron's own runs. Stopping it stops the run, and its card goes back to To do.

## Stop

**Stop** ends a session's process, as Ctrl+C twice would. The conversation stays on disk, and `claude --resume <id>` (or `codex resume <id>`) picks it up again. A Codex thread of the desktop app has no process; stop it in the app.

**Stop the N working** ends every working or in-a-command session, kammacron's runs included, after a confirmation. To keep kammacron from starting more, **Pause** the worker too. Neither is an MCP tool.

## How it knows

kammacron reads `~/.claude/sessions/`, `~/.claude/projects/`, `~/.codex/sessions/` and the process list, and changes nothing in them. `CLAUDE_CONFIG_DIR` and `CODEX_HOME` move where it looks. These files are not a published format, so a new tool version may make the page show less until kammacron catches up.
