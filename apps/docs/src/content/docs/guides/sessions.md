---
title: Sessions on this machine
description: Every Claude Code and Codex session open on the machine, which are spending tokens, which look stuck, and Stop.
sticker: metrics
---

**Sessions** lists every Claude Code and Codex session open on this machine, whoever started it
(a terminal, an IDE, the desktop app or kammacron itself). It refreshes every few seconds while
the page is in view.

Each session says:

- **Working**: a turn is running, so tokens are being spent. **In a command**: it waits on a
  command it ran and keeps spending once the command ends. **Idle**: it waits for you.
- The tokens of its answers in the **last 5 minutes** and the **last hour**: what it wrote and
  what it read (its context, cached or not).
- How it pays, read from the process's environment: **Subscription** (counts against the plan's
  usage limits), **API key** (billed by the token) or **Cloud provider** (Bedrock, Vertex,
  Foundry). Codex shows its sign-in.
- **May be stuck**: working or in a command, with nothing written for 15 minutes.
- **kammacron run #12**: one of kammacron's own runs. Stopping it stops the run, and its card goes
  back to To do.

The usage meters at the top match those on **Cron jobs**: Claude's come from kammacron's last
Claude run, Codex's from its own files.

## Stop

**Stop** ends a session's process, as Ctrl+C twice would. The conversation stays on disk, and
`claude --resume <id>` (or `codex resume <id>`) picks it up again. A Codex thread of the desktop
app has no process of its own. Stop it in the app.

**Stop the N working** ends every session that is working or in a command, kammacron's runs
included, after a confirmation that names them. Idle sessions are left alone. Use it when the
weekly limit is nearly spent. To keep kammacron from starting more, **Pause** the worker too.

Neither is an MCP tool, so an agent can neither list the other sessions nor end one.

## How it knows

Claude Code writes a file per process in `~/.claude/sessions/` (its status: busy, in a command,
idle) and the conversation to `~/.claude/projects/`. Codex writes its conversations to
`~/.codex/sessions/`. kammacron reads those and the process list (`ps`) and changes nothing in
them. `CLAUDE_CONFIG_DIR` and `CODEX_HOME` move where it looks. These files are each tool's own
and not a published format. A new version of either tool may change them, and the page then shows
less until kammacron reads them again.
