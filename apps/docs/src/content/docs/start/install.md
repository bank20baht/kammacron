---
title: Install
description: What kammacron needs, and three ways to run it.
sticker: terminal
---

kammacron needs [Bun](https://bun.sh) 1.3 or later, and whatever your commands use. For Claude steps, also [Claude Code](https://claude.com/claude-code), signed in as the same user.

## Try it

```sh
bunx kammacron start
```

It serves the web app on [http://127.0.0.1:7420](http://127.0.0.1:7420), keeps its data in `~/.kammacron` and prints a sign-in link. The link works once, within 10 minutes. Later, `kammacron open` signs a browser in. Stop with Ctrl+C.

## Keep it running

```sh
bun add -g kammacron && kammacron setup
```

`setup` installs a service (launchd on macOS, `systemd --user` on Linux), waits until it answers and opens the web app, signed in. It warns when `git` or `claude` is not on your `PATH`.

- The service saves your shell's `PATH`. Run `setup` again after it changes.
- It idles at about 210 MB. The first start, which creates the database, briefly takes about 1.1 GB.
- The port is 7420. `kammacron setup --port 7421` picks another, and `setup` without `--port` goes back to 7420.
- Stop a running `kammacron start` first, since it holds the data.
- `kammacron uninstall-service` removes the service and keeps the data. `kammacron install-service` installs it without waiting or opening anything.

## An app in the Dock or taskbar

The web app installs as a PWA with its own window and icon. In Chrome or Edge, use the install icon in the address bar. In Safari (macOS 14+), use _File_ → _Add to Dock_. Browsers install only from `127.0.0.1`, `localhost` or https. The window says so when kammacron is not running.

## One file

From a clone, `bun run compile` builds `dist/bin/kammacron-<os>-<arch>`, with the server, web app and migrations inside.

## Update

`kammacron start` and `kammacron status` say when a newer release is out. Run `kammacron update` to install it (for a `bun add -g` copy) and restart the service. kammacron asks `registry.npmjs.org` once a day. `KAMMACRON_NO_UPDATE_CHECK=1` stops that (set it before `setup`).

Next: [first steps](/start/first-steps/).
