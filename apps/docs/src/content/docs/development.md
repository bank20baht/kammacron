---
title: Development
description: The repository, its checks, and how the pieces fit.
---

```sh
bun install
bun run dev        # server :7420 and ng serve :4200 (proxied to it)
bun run check      # lint, format, styles, typecheck, madge, deps, knip, dup, build, test (pre-push)
bun run styles     # after a component imports a new <baht-*> element: rewrites apps/web/src/elements.css
bun run pack       # dist/package: the npm package
bun run smoke      # installs dist/package into an empty folder and starts it
bun run compile    # dist/bin: the single-file binary
```

| Folder         | What it is                                                                                                                    |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `apps/server`  | Elysia API, MCP, live updates, the worker, scheduler and CLI                                                                  |
| `apps/web`     | The Angular web app, built with `@20baht/ui`                                                                                  |
| `apps/docs`    | This site (Astro and Starlight): `bun run --filter docs dev`; `bun run --filter docs deploy` publishes it to Cloudflare Pages |
| `packages/kit` | The typed client the web app uses                                                                                             |

A page of the web app imports the `<baht-*>` elements its own template draws (`apps/web/src/elements.ts` holds only the shell's). Lint fails on a missing one.

The worker tests use a fake `claude` (`apps/server/test/fixtures/fake-claude.ts`) against real git repositories with a local bare remote. `TEST_DATABASE_URL=postgres://…` runs the server suite on Postgres.

## Words on the page

All text in the web app comes from catalogs in `apps/web/src/app/core/i18n/`: English (`en/`, one file per page) is the source. A component reads it with `t = inject(I18n).t`, as in `t('board.newCard')` or `t('review.count', { count })`. Keys are type-checked, and plurals go through `Intl.PluralRules`. Forms, table columns, dates, durations, money (`@20baht/std/formats`) and the library's validation messages follow the locale. The server's output (alerts, run summaries, error messages) is not translated.

To add a language, write a catalog shaped like `en/` (`ShapeOf<typeof en>`, so a missing key fails the build) and add it to `CATALOGS` and `ENGINE_LOCALE` in `i18n.service.ts`. It then appears under **Settings → This machine → Language**.
