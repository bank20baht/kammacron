---
title: The board
description: Cards, owners, tags, priorities and what a card waits on.
sticker: kanban
---

![The board of one project](../../../assets/board.png)

The board has four columns: **To do**, **Doing**, **Review** and **Done**, for one project or all of them. Drag a card to move it, or focus it and use **Alt+arrow keys**. **New card** opens the full form, and its **▾** also adds a [cron job](/guides/schedules/). The line at the bottom of **To do** adds a card from a title and Enter.

## Add a card, step by step

![How to add a card, in five numbered steps: New card, a title, the owner (Auto pilot or Human), the description, Create card](../../../assets/howto/1-task.png)

## What a card carries

| Field       | What it does                                                                               |
| ----------- | ------------------------------------------------------------------------------------------ |
| Title, body | The task, in Markdown. Paste or drop a screenshot into the body.                           |
| Owner       | **Auto pilot** adds the `auto-pilot` tag, so agents may take the card. **Human** does not. |
| Priority    | A number; higher is picked first.                                                          |
| Tags        | Any labels. `auto-pilot` opens the card to the worker and agent cron jobs.                 |
| Waits on    | Card numbers (`12, 14`). The card is not picked until all of them are done.                |
| Discussion  | Comments. Claude reads every comment on its next run and writes its own at the end.        |

## Which cards Claude takes

On a project's round, a card is picked when it is in **To do**, tagged `auto-pilot`, not marked human, not archived, every card it waits on is done, and the project's worker is on. The highest priority goes first.

A card Claude cannot finish alone comes back in one of three ways:

- It moves to **Review** with a reason (see [review](/guides/review/)).
- It moves back to **To do**, marked human, with a question in a comment.
- It is split: Claude creates `auto-pilot` cards for the parts it can do, makes this card wait on them, and marks this one human.
