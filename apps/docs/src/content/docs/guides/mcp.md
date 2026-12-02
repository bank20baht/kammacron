---
title: Agents and MCP
description: The board as MCP tools for Claude Code, Codex, Claude Desktop and claude.ai.
sticker: key
---

kammacron serves an MCP server at `/mcp`. The worker uses it in every run, and you can too: plan with Claude Code and let it write the cards.

## Claude Code

`kammacron token` prints the command to run, with your API token:

```sh
claude mcp add --transport http kammacron http://127.0.0.1:7420/mcp --header "Authorization: Bearer …"
```

`--scope project` writes the server into the repository's `.mcp.json`. Keep the token out of that file with `${KAMMACRON_TOKEN}`, which Claude Code reads from the environment (see [a real project, start to finish](/start/walkthrough/)):

```sh
export KAMMACRON_TOKEN=$(jq -r .api_token ~/.kammacron/secrets.json)
claude mcp add --scope project --transport http kammacron http://127.0.0.1:7420/mcp \
  --header 'Authorization: Bearer ${KAMMACRON_TOKEN}'
```

## Claude Desktop and claude.ai

They connect over OAuth, which needs an `https://` address. Put a tunnel in front, set **Public URL** in Settings and restart (see [reaching it from elsewhere](/guides/remote/)).

## Tools

| Tool            | What it does                                                         |
| --------------- | -------------------------------------------------------------------- |
| `list_projects` | The projects cards belong to                                         |
| `list_cards`    | Find cards by project, status, tag or text                           |
| `get_card`      | A card with its comments, what it waits on, last run and attachments |
| `create_cards`  | Create cards; cards of one batch can wait on each other by ref       |
| `update_card`   | Change title, body, tags, human, priority or waits_on                |
| `move_card`     | Move to todo, doing, review or done (review needs a reason)          |
| `add_comment`   | Comment on a card                                                    |
| `archive_card`  | Archive a card (there is no delete)                                  |
| `upload_image`  | Upload an image; put the returned Markdown in a body or comment      |
| `get_run`       | A run's summary, error, permission denials and newest 200 events     |
| `get_calendar`  | The cron jobs with their next run, and runs in a range               |

## The worker's own tokens

Each run gets its own `/mcp` token, which expires when the run ends. A worker round may write to the one card it works on. An agent cron job has no card and may write to the cards of its own project only. Only a person can end a review.
