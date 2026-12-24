---
title: Agents and MCP
description: The board as MCP tools for Claude Code, Codex, Claude Desktop and claude.ai.
sticker: key
---

Scheduled agents already have board access. Follow these steps to use the board from an interactive Claude Code session.

## Connect Claude Code

1. In the project directory, run `bunx kammacron token` and execute the printed `claude mcp add` command locally.
2. Start `claude` and check that `/mcp` lists `kammacron`.
3. Try “List this project's To do cards.”

**Keep the token private.** Never commit it or put it in a shared file.

<details>
<summary>Use an environment variable for project-wide setup</summary>

With `jq` and the default data directory, use this instead of step 1. The shared `.mcp.json` stores only a variable reference. Run the export in each shell that starts Claude Code.

```sh
export KAMMACRON_TOKEN=$(jq -r .api_token ~/.kammacron/secrets.json)
claude mcp add --scope project --transport http kammacron http://127.0.0.1:7420/mcp \
  --header 'Authorization: Bearer ${KAMMACRON_TOKEN}'
```

</details>

## Claude Desktop and claude.ai

They connect over OAuth, which needs an `https://` address. Put a tunnel in front, set **Public URL** in Settings and restart (see [remote access](/guides/remote/)).

## Tools

| Tool            | What it does                                                          |
| --------------- | --------------------------------------------------------------------- |
| `list_projects` | The projects cards belong to                                          |
| `list_cards`    | Find cards by project, status, tag or text                            |
| `get_card`      | A card with its comments, what it waits on, last run and attachments  |
| `create_cards`  | Create cards; cards of one batch can wait on each other by ref        |
| `update_card`   | Change title, body, tags, human, priority or waits_on                 |
| `move_card`     | Move to todo, doing (takes the card), review (needs a reason) or done |
| `add_comment`   | Comment on a card                                                     |
| `archive_card`  | Archive a card (there is no delete)                                   |
| `upload_image`  | Upload an image; put the returned Markdown in a body or comment       |
| `get_run`       | A run's summary, error, permission denials and newest 200 events      |
| `get_calendar`  | The cron jobs with their next run, and runs in a range                |

## One taker per card

Moving a card from **To do** to **Doing** takes it. `move_card` refuses a card that is already in Doing, and names the run that has it. Your Claude Code session and a cron job cannot both take the same card.

- **Agent cron jobs** take only cards tagged `auto-pilot` that are not **Human** and not waiting on unfinished cards.
- **Your own MCP client** takes any card in To do. To work on a finished card again, move it to To do first.
- **You** can still move a card anywhere in the web app or with the CLI. If you put one in Doing and the project has a [`rule set doing`](/reference/cli/#webhooks-and-rules) job, that job's agent can take it.

A card your client took stays in Doing until someone moves it. While the [project worker](/guides/worker/) is on, a card with no run that nobody edits for 60 minutes (**Settings → Worker**) raises one alert that names it. Move it back to To do if nobody is on it. A **Human** card raises none.

## The worker's own tokens

Each run gets its own `/mcp` token, which expires when the run ends. A worker round may write to the one card it works on. An agent cron job has no card and may write to the cards of its own project only. Either kind creates cards in its own project only. Only a person can end a review.
