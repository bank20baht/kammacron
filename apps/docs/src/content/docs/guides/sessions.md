---
title: Sessions
description: Check activity and token use, stop a session and resume it later.
sticker: metrics
---

Open **Sessions** to see Claude Code and Codex activity on this machine, including sessions started outside kammacron.

| Status       | Meaning                                               |
| ------------ | ----------------------------------------------------- |
| Working      | The agent is running a turn.                          |
| In a command | The agent is waiting for a command.                   |
| Idle         | No active turn.                                       |
| May be stuck | An active session has written nothing for 15 minutes. |

Check tokens read and written over the last 5 minutes or hour. Claude shows the billing source (subscription, API key or cloud provider). Codex shows the sign-in.

## Stop and resume

- **Stop** ends the process and keeps the conversation. For a session marked **kammacron run**, it also stops that run. Stop desktop Codex threads in the desktop app.
- **Stop the N working** ends all active sessions after confirmation, including those you started yourself. **Pause** the worker to prevent new runs.
- Resume with `claude --resume <id>` or `codex resume <id>`.

<details>
<summary>Where activity comes from</summary>

kammacron reads the process list, `~/.claude/sessions/`, `~/.claude/projects/` and `~/.codex/sessions/`. Set `CLAUDE_CONFIG_DIR` or `CODEX_HOME` to change locations. Tool updates can change these files and affect reporting.

</details>
