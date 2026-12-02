---
title: Alerts and notifications
description: What kammacron tells you, and where.
sticker: mailbox-thai
---

kammacron raises an alert in the app's bell when something needs a person: a schedule's command fails, Claude is not signed in, a card needs review, a run was reverted, a project paused, a round was skipped, the token was refused, or a setup command failed.

The urgent ones are also sent as desktop notifications (macOS `osascript`, Linux `notify-send`; on by default) and to a webhook set in **Settings → Access & notifications**. The webhook gets a JSON `POST`; `text` suits Slack and Discord-compatible hooks:

```json
{
  "text": "*#12 needs review*\nDemo app: Fix login redirect loop",
  "title": "#12 needs review",
  "message": "Demo app: Fix login redirect loop",
  "source": "kammacron"
}
```
