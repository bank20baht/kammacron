---
title: Environment variables
description: What kammacron reads from its environment.
---

| Variable                                               | What it does                                                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `KAMMACRON_PORT`, `PORT`                               | The port (7420)                                                                                                          |
| `KAMMACRON_HOST`                                       | The address to bind (127.0.0.1)                                                                                          |
| `KAMMACRON_DATA_DIR`                                   | The data folder (`~/.kammacron`)                                                                                         |
| `DATABASE_URL`                                         | A Postgres URL; PGlite in the data folder when unset                                                                     |
| `KAMMACRON_PUBLIC_URL`                                 | The public `https://` address, over the one saved in Settings                                                            |
| `KAMMACRON_CLAUDE_BIN`                                 | The `claude` executable (`claude`)                                                                                       |
| `KAMMACRON_CODEX_BIN`                                  | The `codex` executable, for Codex cron jobs (`codex`)                                                                    |
| `KAMMACRON_PASS_ENV`                                   | More variable names to hand on to runs, comma-separated (`NODE_OPTIONS`)                                                 |
| `KAMMACRON_WEB_DIR`                                    | Serve the web app from this folder                                                                                       |
| `KAMMACRON_MIGRATIONS`                                 | Where the database migrations are (the binary unpacks them)                                                              |
| `KAMMACRON_TRUSTED_PROXY`                              | The header a tunnel puts the caller's address in, or the number of proxies ([remote access](/guides/remote/))            |
| `KAMMACRON_NO_UPDATE_CHECK`                            | Set to `1` to stop the daily check for a newer release                                                                   |
| `KAMMACRON_SLACK_WEBHOOK`, `KAMMACRON_DISCORD_WEBHOOK` | A Slack or Discord webhook that gets each [notification](/guides/notifications/)                                         |
| `KAMMACRON_TELEGRAM_TOKEN`, `KAMMACRON_TELEGRAM_CHAT`  | A Telegram bot's token and the chat it writes to; both are needed                                                        |
| `KAMMACRON_LINE_TOKEN`, `KAMMACRON_LINE_TO`            | A LINE channel's token and who it pushes to; both are needed                                                             |
| `CLAUDE_CONFIG_DIR`, `CODEX_HOME`                      | Where Claude Code and Codex keep their files (`~/.claude`, `~/.codex`): agents, sessions and usage limits are read there |
| `KAMMACRON_PROJECT`                                    | The project a CLI command uses when `--project` is not given                                                             |
| `NO_COLOR`                                             | The CLI prints without colour                                                                                            |

Runs get a clean environment of `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_ALL`, `TMPDIR`, `TERM`, `SSH_AUTH_SOCK`, the worker's `PATH`, and what `KAMMACRON_PASS_ENV` names. No API key or token is passed on unless you name it there. Values named like a secret (`TOKEN`, `KEY`, `SECRET`, `PASSWORD`) are redacted from run output.

## Variables for the background service

The service file that `setup` and `install-service` write sets `PATH` and `HOME`. Add other variables to it by hand: `~/Library/LaunchAgents/dev.kammacron.server.plist` on macOS (under `EnvironmentVariables`), or `~/.config/systemd/user/kammacron.service` on Linux (`Environment=` or `EnvironmentFile=` lines). Running `setup` or `install-service` again keeps them and prints their names. `update` leaves the file as it is. The file is readable by your account only.
