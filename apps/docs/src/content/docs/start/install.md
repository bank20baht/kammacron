---
title: Install
description: Start kammacron with Bun on macOS or Linux and sign in.
sticker: terminal
---

You need **macOS or Linux** and [Bun](https://bun.sh) **1.3+**. Claude and Codex are optional.

## Try it

```sh
bunx kammacron start
```

Open the **sign-in link** printed in the terminal. It works once within 10 minutes. Leave the terminal open while you [run your first job](/start/first-steps/).

- Expired link? Run `bunx kammacron open` in another terminal.
- Press **Ctrl+C** to stop. Your data stays in `~/.kammacron`.

## Keep it running

Stop the trial with **Ctrl+C** first. Then install the background service.

```sh
bun add -g kammacron && kammacron setup
```

`setup` opens the app at [127.0.0.1:7420](http://127.0.0.1:7420) and signs you in. The service starts at login.

| To                               | Run                           |
| -------------------------------- | ----------------------------- |
| Open the app                     | `kammacron open`              |
| Change the port                  | `kammacron setup --port 7421` |
| Update and restart               | `kammacron update`            |
| Remove the service and keep data | `kammacron uninstall-service` |

<details>
<summary>Service settings and update checks</summary>

- The service uses launchd on macOS or `systemd --user` on Linux. Rerun `setup` after changing your shell's `PATH`. Without `--port`, it resets the port to 7420.
- Allow about 1.1 GB of memory for the first start and 210 MB when idle.
- Use `kammacron install-service` to install without opening the browser.
- To disable daily npm update checks, set `KAMMACRON_NO_UPDATE_CHECK=1` before setup.

</details>

<details>
<summary>Dock, taskbar or standalone binary</summary>

- **Chrome or Edge** — Use the install icon in the address bar on localhost, 127.0.0.1 or HTTPS.
- **Safari on macOS 14+** — Choose **File → Add to Dock**.
- **From source** — Run `bun run compile` in the repository to build `dist/bin/kammacron-<os>-<arch>`.

</details>
