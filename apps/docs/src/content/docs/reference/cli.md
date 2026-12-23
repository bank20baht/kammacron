---
title: CLI
description: Manage the server, projects, cards and schedules from a terminal.
---

Run `kammacron <command>` after [installing globally](/start/install/#keep-it-running). For a trial, use `bunx kammacron <command>`. Service installation and updates require a permanent install.

## Common commands

| Command                                 | What it does                                                                                               |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `setup`                                 | Install the service, wait until it answers, open the web app. `--port`, `--data-dir`. Safe to run again    |
| `start`                                 | Run in the foreground. `--port` (7420), `--host` (127.0.0.1), `--data-dir` (`~/.kammacron`), `--no-worker` |
| `open`                                  | Open the web app in the browser                                                                            |
| `status`                                | Is it running, on which port, paused or not, the run going, how many cards wait for review                 |
| `pause` / `resume`                      | Pause or resume new work across projects. Add `--stop-running` to pause and request cancellation.          |
| `token`                                 | The `claude mcp add` command, with the API token                                                           |
| `install-service` / `uninstall-service` | Run it in the background at login: launchd on macOS, `systemd --user` on Linux, with your `PATH`           |
| `update`                                | Install the latest kammacron and restart the service                                                       |
| `version`                               | The installed version                                                                                      |

## Projects and cards

Start the server with `kammacron start` or `kammacron setup` first. The CLI reads the server address and credentials from the same data directory. Use `--data-dir DIR` when you run more than one instance.

```sh
kammacron init demo --path .
kammacron project list
kammacron project use demo
```

<details>
<summary>Link two cards and send one for review</summary>

```sh
build=$(kammacron card add "Build release" --owner human -q)
test_id=$(kammacron card add "Test release" --tag qa -q)
kammacron card block "$test_id" --by "$build"
kammacron card list --blocked
kammacron card done "$build"
kammacron card move "$test_id" doing
kammacron card comment "$test_id" "Smoke test passed"
kammacron card move "$test_id" review --reason "Check the result"
kammacron board
```

</details>

`init` creates or selects a project in the current directory. When a command needs a project, `--project` takes precedence over `KAMMACRON_PROJECT`, then the selection saved by `init` or `project use`, a matching working directory, and finally the only active project. Commands using global card, run or schedule IDs address that ID directly.

Use `card show` to read a card, `card approve` or `card send-back ID "comment"` to resolve a review, and `card assign ID human` or `card assign ID auto-pilot` to change ownership. `card add` and `card comment` accept `--request-key KEY` for repeat submissions. `project archive SLUG --yes` requires confirmation. Use `--dry-run` to preview a project change where supported.

## Schedules and executions

```sh
kammacron cron explain '0 9 * * MON-FRI' --timezone Asia/Bangkok
kammacron cron add check --cron '0 9 * * MON-FRI' --timezone Asia/Bangkok \
  --create-card "Check the queue" --duplicate skip-if-open --tag ops
kammacron cron add tests --every 1h --command 'bun test' --retries 2 \
  --backoff exponential --overlap skip --notify-after 3 --suspend-after 5
kammacron cron list
```

Use the schedule and run IDs from your own lists.

```sh
kammacron cron history 2 --limit 10
kammacron run list --failed --json
kammacron run logs job-12 --follow
```

`--every` accepts intervals from 5 minutes through 7 days and the first execution is due immediately. `--cron` accepts five fields or a macro like `@daily`. The default zone is the server's local time. Offline `cron explain` defaults to the CLI machine's zone.

### Actions and recurring cards

Choose one action per schedule. Besides `--command` and `--create-card`, use `--url URL`, `--playbook NAME` or `--agent claude|codex --prompt TEXT` with optional `--use-board`. A recurring card defaults to human ownership. `skip-if-open` waits for the previous card to close, `always-create` makes a fresh card each time, and `reopen` returns a completed card to Todo. Archived cards are left alone.

### Manage jobs

`cron edit ID` changes a schedule. `cron run` requests its next execution now. Use `cron disable` and `cron enable` to suspend and resume a schedule. An enabled schedule waits for its next time. `cron stop` stops current command or URL executions. Command and URL jobs support `--overlap skip|queue|parallel`, `--backoff linear|exponential`, `--retries 0..5`, a failure notification threshold and automatic suspension. `--missed skip` skips a missed time after the next occurrence has passed. The default `run-once` catches up once.

### Inspect runs

Numeric IDs identify agent or playbook runs. `job-N` identifies command, URL or recurring card executions. Use `run show`, `run logs`, `run stop` or `run retry` with these IDs. Retry uses the current schedule or requests just the original card if it is still eligible. Live command output is a rolling tail. Only a shorter summary survives long term.

## Worker controls and terminal

- `status` and `worker status` report active work. `doctor` checks service state, tools and project paths.
- `worker enable`, `worker disable` and `worker run-now` control project card processing. Enabled schedules run independently. `worker configure --job-limit 4` caps concurrent commands and URL checks in the project. `worker limits` shows agent limits.
- `pause` prevents new work globally. `pause --stop-running` also requests cancellation. `stop --all` requests cancellation without pausing. Use `resume` to allow work again.
- `board --watch` refreshes the board. `tui` opens a read-only browser. Move with arrows or `hjkl`, press Enter for details and `q` to quit.
- `completion bash`, `completion zsh` and `completion fish` print shell scripts. For example, run `source <(kammacron completion bash)` in Bash.
- Check `kammacron card --help` or a command's `--help` for accepted flags. Use `--json` for scripts or `--quiet` for IDs where available. Exit codes are 0 for success, 1 for other errors, 2 for invalid input, 3 for an unavailable server, 4 for missing resources, 5 for authentication failures and 6 for conflicts.

## Schedule files

Save a file named `kammacron.yaml` or specify `--file PATH`.

```yaml
project: demo
timezone: Asia/Bangkok
schedules:
  - name: Monday review
    cron: '0 9 * * MON'
    create_card:
      title: Review last week's failures
      owner: human
      tags: [ops]
      duplicate: skip-if-open
  - name: Test suite
    interval_minutes: 60
    command: bun test
    retries: 2
    overlap: skip
    missed: run-once
    on_failure:
      create_card: true
      tags: [ci]
```

```sh
kammacron validate
kammacron plan
kammacron apply --dry-run
kammacron apply
kammacron export > exported.yaml
```

`validate` checks the file offline. `plan` checks the existing project and lists changes. `apply` writes all changes in one transaction, matching by schedule name. Missing schedules are preserved, so renaming creates another schedule. Check the plan for execution targets, as omitting `ssh_host` and `docker_image` selects local execution. Export includes commands and prompts. Check files for secrets before sharing.

## Optional integrations

### Webhooks and rules

`hook create github`, `hook create gitlab` or `hook create generic` prints a project path and secret. Each project has one active provider. Creating another rotates its secret. Configure your service to deliver to the path over HTTPS using that secret. `hook disable` revokes it. Rotating the API token leaves it working. Generic requests use a bearer token, a unique `Idempotency-Key` header, and JSON such as `{"title":"Review report","body":"See dashboard"}`.

Opened issues create human-owned cards. Use `card link ID URL` with the exact pull request or merge request URL. A matching merge delivery can complete the linked card, leaving active worker claims, archived cards and reviews alone. `rule set create inbox` applies a tag on creation. `rule set review 2` or `rule set doing 2` makes an owner move request schedule 2 in that project. Replace the target with `off` to clear the rule.

### SSH and Docker

For a command schedule, `--ssh HOST` uses the server's configured SSH client and runs a shell in the remote home directory. `--docker IMAGE` mounts the project directory **writable** at `/work`. Use trusted images and commands. `--local` switches back to local execution. Stopping a local client may leave remote work running.

### Notifications

Optional notification settings belong in the server process environment. Set `KAMMACRON_SLACK_WEBHOOK` or `KAMMACRON_DISCORD_WEBHOOK`, or pair `KAMMACRON_TELEGRAM_TOKEN` with `KAMMACRON_TELEGRAM_CHAT` or `KAMMACRON_LINE_TOKEN` with `KAMMACRON_LINE_TO`. Configure the service environment separately when running in the background.
