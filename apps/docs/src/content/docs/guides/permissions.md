---
title: Permissions and safety
description: The allowlist every Claude step gets, and what is always refused.
sticker: shield
---

kammacron never runs Claude Code with `--dangerously-skip-permissions`. Every Claude step gets an `--allowedTools` and a `--disallowedTools` list. Anything not allowed is refused and recorded on the run. Command steps of the playbook run as written.

## Allowed in every run

- reading and editing files in the project's directory, and reading the card's attachments. To reach outside it, allow the path: `Read(//home/me/shared/**)`, `Edit(//home/me/worktrees/**)`;
- the kammacron MCP tools, and the project's enabled MCP servers (from `.mcp.json`);
- git: `status`, `diff`, `log`, `show`, `add`, `commit`, `fetch`, `pull`, `push`, `rebase`, `merge`, `cherry-pick`, `revert`, `restore`, `checkout`, `switch`, `branch`, `worktree`, `tag`, `rev-parse`, `stash`, `merge-base`, `ls-files`, `blame`, `mv`, `rm`;
- the project's allowed bash commands (`Bash(bun run test:*)`) and the step's more allowed Bash commands;
- `WebSearch` and `WebFetch`, only with web tools on.

## Always refused

Commands that can lose work, whatever the project allows: force pushes (`--force`, `-f`, `--force-with-lease`, a `+` refspec), `git push --delete` and `--mirror`, `--no-verify` on push or commit, `git commit -n`, `git reset --hard`, `git clean`, `git filter-branch`, `git branch -D`, `git config`, `git remote` and `git -c`.

Each run lists the commands Claude tried and was refused. **Open project permissions** goes to the allowlist.

## The directory's own `.claude/`

A run does not load the directory's `.claude/settings.json` or `settings.local.json` (a committed hook or `apiKeyHelper` would run outside the lists above), nor its skills, commands and agents. Claude gets the instructions from `CLAUDE.md`, `.claude/CLAUDE.md` and `.claude-worker/prompt.md`; `@file` imports are not expanded and `CLAUDE.md` files in subdirectories are not read. Your settings in `~/.claude` apply as usual.

## Limits

The git rules match the command's text, so they stop mistakes, not a determined attacker, and an allowed command such as your test runner runs whatever the repository says. A run has your user's access to the machine: use repositories you trust that much, or run kammacron as its own user, in a container or in a virtual machine.

kammacron does not check where a run pushed, gate its diff or revert it; put such checks in the playbook, hooks and project instructions. `kammacron pause` stops the worker everywhere, at once.
