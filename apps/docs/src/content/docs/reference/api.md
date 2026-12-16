---
title: HTTP API
description: The REST API under /api, its OpenAPI document, and authentication.
---

Find the OpenAPI document at `/openapi/json`. The web app uses a session cookie. For these examples, set `TOKEN` in your shell to the API token shown by `bunx kammacron token` and replace `1` with your project ID.

## List cards

```sh
curl -H "Authorization: Bearer $TOKEN" \
  'http://127.0.0.1:7420/api/cards?project_id=1'
```

For card writes, reuse the same `Idempotency-Key` header on retries to prevent duplicates.

## Schedule a job

Choose `cron` or `interval_minutes` and one action from `command`, `url`, `create_card`, `playbook` or `agent` (use `claude` or `codex` with a `prompt`).

This example schedules Codex to take a card every hour.

```sh
curl -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{
    "name": "hourly codex",
    "agent": "codex",
    "prompt": "Take one auto-pilot card and report the result on it.",
    "use_board": true,
    "cron": "0 * * * *"
  }' \
  http://127.0.0.1:7420/api/projects/1/schedules
```

## Optional fields

- `random_minutes` — Use `240` with `0 9 * * *` to run once between 09:00 and 13:00 daily.
- `fallback_agent` — Let the other agent take over at a usage limit or sign-in failure.
- `leftover` — Use `{"window":"short","left":0.3,"within_minutes":60}` to run only with at least 30% left and a reset within one hour.

Routes marked as tools are available over [MCP](/guides/mcp/).
