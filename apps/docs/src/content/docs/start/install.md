---
title: Install
description: What kammacron needs, and three ways to run it.
sticker: terminal
---

kammacron needs [Bun](https://bun.sh) 1.3 or later on the machine that runs it, and whatever your commands use. For Claude steps, also [Claude Code](https://claude.com/claude-code), signed in as the same user.

## Try it

```sh
bunx kammacron start
```

It serves the web app on [http://127.0.0.1:7420](http://127.0.0.1:7420) and keeps its data in `~/.kammacron`. Stop it with Ctrl+C.

It also prints a link that signs your browser in. Click it. The link holds a one-time code, not the API token, and works once, within 10 minutes. After that, `kammacron open` signs a browser in. A service (below) prints no link, so none lands in its log.

## Keep it running

```sh
bun add -g kammacron && kammacron setup
```

`setup` installs a service (launchd on macOS, `systemd --user` on Linux), waits until it answers and opens the web app in your browser, signed in. It warns when `git` or `claude` is not on your `PATH`.

- The service saves your shell's `PATH`, so runs find your tools as your terminal does. Run `setup` again after the `PATH` changes.
- It idles at about 210 MB of memory. The first start, which creates the database, briefly takes about 1.1 GB.
- It listens on port 7420. `kammacron setup --port 7421` picks another. Running `setup` again without `--port` goes back to 7420.
- A running `kammacron start` holds the data. Stop it first.
- `kammacron uninstall-service` removes the service and keeps the data. `kammacron install-service` installs it without waiting or opening anything.

## An app in the Dock or taskbar

The web app installs as an app of its own (a PWA), with its own window and icon:

- **Chrome or Edge** (macOS, Windows, Linux): the install icon at the right of the address bar, or the menu → _Cast, save and share_ → _Install page as app_.
- **Safari** (macOS 14+): _File_ → _Add to Dock_.

Its right-click menu (Dock or taskbar) jumps to the Board, Cron jobs or Runs. It is still the server on this machine: when kammacron is not running, the window says so and how to start it (`kammacron start`, or `setup` to keep it running). Browsers install from `127.0.0.1` or `localhost`, or over https, but not from another machine's address over plain http.

## One file, nothing to install

From a clone of the repository:

```sh
bun run compile    # dist/bin/kammacron-<os>-<arch>
```

The binary holds the server, the web app and the database migrations.

Next: [first steps](/start/first-steps/).

## Update

When a newer release is out, `kammacron start` and `kammacron status` say so and the web app shows it. Run:

```sh
kammacron update
```

It installs the release (for a `bun add -g` copy) and restarts the service. kammacron asks `registry.npmjs.org` once a day for this. `KAMMACRON_NO_UPDATE_CHECK=1` stops it (set it before `setup`, so the service has it too).
