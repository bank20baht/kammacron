---
name: add-card
description: Turn an idea, a change or a bug into cards on the kammacron board, without doing the work. Use for "/add-card" or "add a card".
---

# Add a card

1. `list_projects` (MCP server `kammacron`): take the project whose directory is this repository.
2. Read the code the idea touches, and `list_cards` so nothing is filed twice.
3. Ask one question at a time, each with the answer you would pick. Told to answer them yourself?
   Take your own answers.
4. Write the cards: a title that says the outcome, and a body with the files, what to change and
   "Done when". Tag `auto-pilot` when it is reversible and its done condition is clear; set
   `human: true` for security, data, deploys or a product decision.
5. One `create_cards` call. Do not start the work and do not change a file.
6. Answer in the user's language, in two lines: the cards' numbers, titles and tags.
