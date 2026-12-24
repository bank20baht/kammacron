# kammacron

Kammacron is a self-hosted Kanban board and cron scheduler with a CLI and web app. Schedule recurring cards, run shell commands, check URLs, or ask Claude and Codex to work on your board. Review failures and results in the same project.

- Cards tagged `auto-pilot` are open to agents. They reach the board over MCP, take a card and write the result on it.
- Cron jobs run every N minutes, hourly, daily, weekdays, weekly, or on a cron expression, or at a random time in a window (09:00 to 13:00) for spot checks. Each job runs an agent, command, URL check or playbook, or creates a card.
- A failing command opens a card and notifies you (desktop or webhook).
- A job can run on usage instead of the clock: when a usage window resets soon with much of it unspent, so what you pay for is not lost.
- When Claude or Codex reaches its usage limit, its jobs wait for the reset, or the other agent takes over. A card it was working on goes back with a note of where it stopped.
- A playbook is a list of steps, each a command or Claude, run in order for a card. If one fails, the rest stop and the card goes to review.
- It uses the `claude` and `codex` you installed and signed in to. Commands need only a shell.

For example: tag cards `auto-pilot`, then add a cron job **Codex, hourly** with the prompt "Take one auto-pilot card, do it, and write the result on the card." Each hour Codex takes the best card and leaves what it did on it.

## Install

You need [Bun](https://bun.sh) 1.3+ on macOS or Linux. Claude steps also need [Claude Code](https://claude.com/claude-code), signed in.

```sh
bunx kammacron start                      # try it: http://127.0.0.1:7420
bun add -g kammacron && kammacron setup   # keep it
```

`setup` runs it in the background from now on (launchd on macOS, `systemd --user` on Linux), waits until it answers and opens it in your browser, signed in. `--port` picks another port.

## From the terminal

With the server running, open another terminal in your project directory. These commands use the CLI on the main branch. From a checkout, run `bun apps/server/src/cli.ts` in place of `kammacron`.

```sh
kammacron init demo
kammacron card add "Review the backup plan" --owner human
kammacron cron add weekly --cron '0 9 * * MON' --create-card "Check backups"
kammacron cron explain '0 9 * * MON'
kammacron board
```

The weekly schedule skips creation while its previous card is open. Use `kammacron tui` to browse the board, `kammacron run list --failed` to find failures and `kammacron doctor` to inspect the installation. The [CLI guide](apps/docs/src/content/docs/reference/cli.md) covers YAML plans, automation and integrations.

## From the web app

1. Add a project under **Settings → Projects** and set its directory.
2. Add a cron job under **Cron jobs**. Choose **Runs: Command**, set **When**, and give it a command such as `curl -fsS --max-time 10 https://example.com/health`. While it passes, nothing happens. When it fails you get one card and one notification.
3. For an agent, sign in once with `claude` or `codex`, then add a job with **Runs: Claude** or **Codex**, a prompt, and **Use the Kanban board** ticked.

## Documentation

Everything else is at [kammacron.pages.dev](https://kammacron.pages.dev): the worker and playbooks, the CLI, remote access, where data is kept and for how long, and MCP. How the design got here: [`docs/spec.md`](docs/spec.md) (Thai; its notes at the top say which parts are history by now). What the `@20baht/*` libraries lacked while building it: [`LIB_GAP.md`](LIB_GAP.md).

## Development

```sh
bun install
bun run dev        # server :7420 and ng serve :4200 (proxied to it)
bun run check      # lint, format, styles, typecheck, madge, deps, knip, dup, build, test (pre-push)
bun run pack       # dist/package: the npm package
bun run smoke      # installs dist/package into an empty folder and starts it
bun run compile    # dist/bin: the single-file binary
```

| Folder         | What it is                                            |
| -------------- | ----------------------------------------------------- |
| `apps/server`  | Elysia API, MCP, live updates, worker, scheduler, CLI |
| `apps/web`     | Angular and `@20baht/ui` pages                        |
| `apps/docs`    | The documentation site (Astro and Starlight)          |
| `packages/kit` | The typed client the web app uses                     |

More in the [development guide](https://kammacron.pages.dev/development/): styles, tests and adding a language.
