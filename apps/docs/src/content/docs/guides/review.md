---
title: Review a card
description: Approve a result, request changes or take over a task.
sticker: verified
---

Open **Review**, choose a card and read the reason and latest comments. Choose an action and confirm.

| Action           | Result                                                                    |
| ---------------- | ------------------------------------------------------------------------- |
| **Approve**      | Moves the card to **Done**. You handle any merge or push.                 |
| **Send back**    | Add a note about what to change. The worker reads it on the next attempt. |
| **I'll take it** | Keeps the card in **Review** and marks it **Human**.                      |

![Review queue with the reason, comment field and three actions](../../../assets/howto/4-review.png)

## Why did the card come back?

- The agent needs a decision, reached its turn limit or left the card in **Doing**.
- A [playbook](/guides/playbook/) step failed. Look for the step name and output in the comments.
- A run stopped or timed out twice. Check the [worker settings](/reference/settings/).
