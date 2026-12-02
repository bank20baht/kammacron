---
title: Review
description: Why a card waits for you, and the three things you can do with it.
sticker: verified
---

A card goes to **Review** when a person should decide:

- Claude moved it there with a reason;
- a playbook step failed: the reason names the step, and the end of its output is a comment on the card;
- the Claude step ended without moving the card, or hit its max turns;
- a run was stopped, or ran past the stale time, twice.

![A card waiting in Review, with its reason](../../../assets/review.png)

![How to review a card, in six numbered steps: open Review, pick the card, read why the agent sent it, choose Send back, Approve or I'll take it, say what to change, confirm](../../../assets/howto/4-review.png)

- **Send back**: Claude tries again, reading your note and the earlier runs' summaries.
- **Approve**: the card is done. kammacron merges and pushes nothing, so ship a waiting branch yourself.
- **I'll take it**: marks the card human, and the worker leaves it.
