---
title: Permissions and safety
description: The allowlist every Claude step gets, and what is always refused.
sticker: shield
---

Open **Settings → Projects**, choose the project and select **Permissions**. If a tool shows **Denied**, check the command in **Runs** and click **Open project permissions**.

**Use trusted repositories.** Playbook commands run as written with your account's access. Even a test runner executes project code. Use a separate account, container or VM for isolation.

## Claude permissions

- Claude can edit project files and read card attachments. To allow external paths, add rules such as `Read(//home/me/shared/**)` or `Edit(//home/me/worktrees/**)`.
- Claude can use kammacron's MCP tools and enabled servers from `.mcp.json`.
- Add needed commands such as `Bash(bun run test:*)` under **Allowed Bash commands** or on a single playbook step.
- Enable web tools for `WebSearch` and `WebFetch`.

<details>
<summary>Allowed Git commands, including push</summary>

`status`, `diff`, `log`, `show`, `add`, `commit`, `fetch`, `pull`, `push`, `rebase`, `merge`, `cherry-pick`, `revert`, `restore`, `checkout`, `switch`, `branch`, `worktree`, `tag`, `rev-parse`, `stash`, `merge-base`, `ls-files`, `blame`, `mv`, `rm`

</details>

## Always refused

Commands that can lose work, whatever the project allows: force pushes (`--force`, `-f`, `--force-with-lease`, a `+` refspec), deleting a remote branch (`git push --delete`, `-d`, a `:branch` refspec), `git push --mirror`, a program named on the command line (`--exec`, `--receive-pack`, `--upload-pack` on push, fetch or pull), `--no-verify` on any Git command, `git commit -n`, `git reset --hard`, `git clean`, `git filter-branch`, `git branch -D`, `git config`, `git remote` and `git -c`.

Git rules match command text. kammacron does not verify push destinations, gate diffs or revert changes. Review changes before shipping.

## Settings and instructions

Claude uses `--allowedTools` and `--disallowedTools` with your `~/.claude` settings. Project settings, hooks and skills are not loaded automatically.

Project instructions come from `CLAUDE.md`, `.claude/CLAUDE.md` and `.claude-worker/prompt.md`. Nested `CLAUDE.md` files and `@file` imports are skipped.

Run `kammacron pause` to prevent new work across projects. Add `--stop-running` to request cancellation of active work too.
