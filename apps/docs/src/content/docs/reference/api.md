---
title: HTTP API
description: The REST API under /api, its OpenAPI document, and authentication.
---

The web app uses the HTTP API under `/api`. The OpenAPI document is at `/openapi/json`.

Every request needs the API token as `Authorization: Bearer <token>` (`kammacron token` shows it) or the web session's cookie. `kammacron open` signs a local browser in with a one-time code; other browsers ask for the token once.

```sh
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:7420/api/cards?project_id=1
```

Card writes accept an `Idempotency-Key` header, which stops a retry from creating a card twice.

A cron job runs exactly one of `command`, `url`, `create_card`, `playbook` or `agent` (`claude` or `codex`, with a `prompt`), on a `cron` expression or every `interval_minutes`. With `random_minutes`, each cron time opens a window that long and the job runs once in it, at a minute picked anew each time (`"cron":"0 9 * * *","random_minutes":240`: some time from 09:00 to 13:00). An agent job's `fallback_agent` (the other agent) runs it instead while `agent` is at its usage limit or signed out, and its `leftover` (`{"window":"short","left":0.3,"within_minutes":60}`) makes it run only while that much of the window is unspent and it resets that soon:

```sh
curl -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"name":"hourly codex","agent":"codex","prompt":"Take one auto-pilot card, do it, and write the result on the card.","use_board":true,"cron":"0 * * * *"}' \
  http://127.0.0.1:7420/api/projects/1/schedules
```

The routes marked as tools are also served over MCP (see [agents and MCP](/guides/mcp/)).
