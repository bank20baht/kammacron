---
title: Reaching it from elsewhere
description: A tunnel, allowed hosts, a public URL for OAuth, and the proxy's address header.
sticker: tunnel
---

kammacron binds `127.0.0.1`. Every browser signs in, with `kammacron open` on the same machine or the API token anywhere else. To reach it from another device:

1. Put a tunnel in front of port 7420 (Cloudflare Tunnel, Tailscale, ngrok…).
2. Add the tunnel's host under **Settings → Access & notifications → Allowed hosts**. Other hosts are refused.
3. Open it and give the API token once (`kammacron token` shows it).

For **claude.ai** and **Claude Desktop**, set **Public URL** (or `KAMMACRON_PUBLIC_URL`) to the tunnel's `https://` address and restart. `/mcp` then speaks OAuth, and the consent page needs your session. An OAuth client reaches the MCP tools only. **Settings → Rotate token** disconnects all of them.

Callers through a tunnel share one rate limit on the OAuth endpoints. Behind a proxy that writes the header itself, set `KAMMACRON_TRUSTED_PROXY` to the header that carries the caller's address (`cf-connecting-ip` for Cloudflare Tunnel) or to the number of proxies that append to `X-Forwarded-For`.
