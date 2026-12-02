---
title: Permissions and safety
description: The allowlist every Claude step gets, and what is always refused.
sticker: shield
---

kammacron never runs Claude Code with `--dangerously-skip-permissions`. Every Claude step gets an `--allowedTools` list and a `--disallowedTools` list. Anything not allowed is refused and recorded on the run. Command steps of the playbook run as written.

## Allowed in every run

- reading and editing files **in the project's directory**, and reading the card's attachments. To reach outside it (a git worktree beside the project, a shared folder), allow the path: `Read(//home/me/shared/**)`, `Edit(//home/me/worktrees/**)`;
- the kammacron MCP tools, and the project's **enabled MCP servers** (from the directory's `.mcp.json`);
- git, so the project's instructions can pick the workflow: `status`, `diff`, `log`, `show`, `add`, `commit`, `fetch`, `pull`, `push`, `rebase`, `merge`, `cherry-pick`, `revert`, `restore`, `checkout`, `switch`, `branch`, `worktree`, `tag`, `rev-parse`, `stash`, `merge-base`, `ls-files`, `blame`, `mv`, `rm`;
- the project's **allowed bash** commands, such as `Bash(bun run test:*)`, and the step's own **more allowed Bash commands**, such as `Bash(ssh app-1:*)`;
- `WebSearch` and `WebFetch`, only with **web tools** on.

## Always refused

Commands that can lose work, whatever the project allows: force pushes (`--force`, `-f`, `--force-with-lease`, a `+` refspec), `git push --delete` and `--mirror`, `--no-verify` on push or commit, `git commit -n`, `git reset --hard`, `git clean`, `git filter-branch`, `git branch -D`, `git config`, `git remote` and `git -c`.

## Commands blocked by the allowlist

Each run lists the commands Claude tried and was refused. Allow only what the project needs. **Open project permissions** goes straight to the list.

## The directory's own `.claude/`

A run does not load the directory's `.claude/settings.json` or `settings.local.json`, because a committed hook or `apiKeyHelper` would run commands outside the lists above. Its skills, commands and agents are not loaded either. kammacron passes Claude the instructions from `CLAUDE.md`, `.claude/CLAUDE.md` and `.claude-worker/prompt.md`. `@file` imports in them are not expanded, and `CLAUDE.md` files in subdirectories are not read. Your own settings in `~/.claude` apply as usual.

## What the lists are not

The git rules match the command's text. They stop mistakes, not a determined attacker: git has many spellings, and an allowed command such as your test runner runs whatever the repository says. A run has your user's access to the machine, so point kammacron only at repositories you trust that much, or run it as its own user, in a container or in a virtual machine.

## What kammacron does not do

kammacron does not check where a run pushed, gate its diff or revert it. Put such checks in the playbook (a test step after Claude, a deploy step only after it), the repository's hooks and the project's instructions.

`kammacron pause` stops the worker everywhere, at once.
