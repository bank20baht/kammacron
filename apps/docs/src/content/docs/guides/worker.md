---
title: Project worker
description: Run a playbook for queued cards and troubleshoot interrupted work.
sticker: ai-agent
---

Use the worker to run a [playbook](/guides/playbook/) for each eligible card. For Claude or Codex with your own prompt on a timer, [add a cron job](/guides/schedules/#agent).

## Start the worker

1. Open **Settings → Projects** and choose a project with a directory.
2. Check the playbook. New projects start with one Claude step. Enable **Run this project on its schedule** and save.
3. Put an unblocked [card](/guides/board/) in **To do** with `auto-pilot` or `playbook:<name>`. Leave **Human** cards for people.
4. Click **Run now** or wait for the next round. Open **Runs**, select the run and check **Timeline** for actions and results.

By default the worker checks every 30 minutes and processes up to three cards in sequence. An empty queue uses no Claude calls.

![Runs and Timeline showing tool calls and their results](../../../assets/howto/5-runs.png)

## Understand the result

The worker moves a card to **Doing** and runs its steps in the project directory. Successful work goes to **Done**. Failed steps go to [Review](/guides/review/) with their output.

- **Watch** — When unsure, Claude returns the card to **To do** for a person and asks a question.
- **Autopilot** — Claude makes reversible decisions and records them in a comment.

## Interrupted runs

| Issue                  | What to do                                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------------------- |
| Missing directory      | Check the project path. The round skips the card.                                                     |
| Signed out             | Sign in with `claude` and click **Run now**.                                                          |
| Usage limit            | Read the handover comment. Claude work waits for a reset or an hour. Command-only playbooks continue. |
| Stopped or timed out   | The first interruption returns the card to **To do**. The second sends it to **Review**.              |
| Tool marked **Denied** | Check [project permissions](/guides/permissions/).                                                    |

**Settings → Worker** controls timeouts (60 minutes) and concurrency (one run by default, at most one per project).

<details>
<summary>What Claude reads and what it can change</summary>

Each Claude step receives the card, comments, prior runs and project rules from `CLAUDE.md`, `.claude-worker/prompt.md` and **Extra rules for Claude**. Attachments are copied outside the project.

Claude is instructed to work on one card, follow the owner's instructions and leave a comment. It must avoid force pushes and `--no-verify`, and skip pushes and deployments unless instructed.

</details>
