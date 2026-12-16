---
title: Create and move cards
description: Assign work to a person or agent and set priorities and dependencies.
sticker: kanban
---

1. Open **Board**, choose a project and click **New card**.
2. Enter a **Title**. In **Description**, explain what counts as done. You can paste screenshots or use Markdown.
3. Choose **Owner**, then click **Create card**.

| Owner      | Who can take it                               |
| ---------- | --------------------------------------------- |
| Human      | A person                                      |
| Auto pilot | An agent via the `auto-pilot` tag             |
| Nobody     | Clear the owner when editing an existing card |

For a quick task, type a title at the bottom of **To do** and press **Enter**.

![New card form showing title, owner, description and Create card](../../../assets/howto/1-task.png)

## Move work forward

Drag a card between **To do**, **Doing**, **Review** and **Done**, or focus it and press **Alt + arrow**. Use [Review](/guides/review/) for decisions.

- **Priority** — Higher numbers go first.
- **Waits on** — Enter card numbers like `12, 14`. Both must be done before the agent starts.
- **Discussion** — Leave a note for the next Claude run.

## Why is my card still in To do?

Check that it is active, unblocked and assigned to **Auto pilot**. Then set up an [agent job](/guides/schedules/#agent) or enable the [project worker](/guides/worker/). A `playbook:<name>` tag also lets the worker take an eligible card.

If Claude returns a card to **Human**, check the comments for a question or a list of smaller tasks.
