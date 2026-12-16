---
title: Alerts and notifications
description: What kammacron tells you, and where.
sticker: mailbox-thai
---

Click the **bell** to check failures, pending reviews, paused projects, skipped rounds and sign-in or setup issues.

Open **Settings → Access & notifications** to choose where urgent alerts go.

- **Desktop notifications** are on by default for macOS (`osascript`) and Linux (`notify-send`).
- **Webhook URL** accepts a destination for JSON `POST` requests. Slack-compatible hooks can read the `text` field.

## Example webhook payload

```json
{
  "text": "*#12 needs review*\nDemo app: Fix login redirect loop",
  "title": "#12 needs review",
  "message": "Demo app: Fix login redirect loop",
  "source": "kammacron"
}
```
