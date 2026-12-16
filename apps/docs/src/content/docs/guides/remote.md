---
title: Remote access
description: A tunnel, allowed hosts, a public URL for OAuth, and the proxy's address header.
sticker: tunnel
---

On the same machine, use `bunx kammacron open`. To sign in from another device, follow these steps.

1. Set up an HTTPS tunnel to `127.0.0.1:7420`.
2. Add its hostname under **Settings → Access & notifications → Allowed hosts**.
3. Open the tunnel URL and sign in with the API token from `bunx kammacron token`. Keep it private.

## Connect Claude Desktop or claude.ai

Set **Public URL** or `KAMMACRON_PUBLIC_URL` to the HTTPS tunnel URL and restart. Sign in to approve OAuth access to `/mcp`. Clients can use MCP tools only. **Settings → MCP → Rotate token** disconnects all clients.

## Proxy settings

Callers through a tunnel share one rate limit on the OAuth endpoints. Behind a proxy that writes the header itself, set `KAMMACRON_TRUSTED_PROXY` to the header that carries the caller's address (`cf-connecting-ip` for Cloudflare Tunnel) or to the number of proxies that append to `X-Forwarded-For`.
