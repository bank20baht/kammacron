---
title: การพัฒนา
description: 'repository, การตรวจสอบ และส่วนต่างๆ ประกอบกันอย่างไร'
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

| โฟลเดอร์        | คืออะไร                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------- |
| `apps/server`  | Elysia API, MCP, การอัปเดตสด, worker, scheduler และ CLI                                                            |
| `apps/web`     | เว็บแอป Angular สร้างด้วย `@20baht/ui`                                                                               |
| `apps/docs`    | เว็บนี้ (Astro และ Starlight): `bun run --filter docs dev`; `bun run --filter docs deploy` เผยแพร่ไป Cloudflare Pages |
| `packages/kit` | client แบบมี type ที่เว็บแอปใช้                                                                                        |

หน้าของเว็บแอปนำเข้าเฉพาะ element `<baht-*>` ที่เทมเพลตของตัวเองวาด (`apps/web/src/elements.ts` เก็บเฉพาะของ shell) ถ้าขาดไป lint จะล้มเหลว

เทสต์ของ worker ใช้ `claude` ปลอม (`apps/server/test/fixtures/fake-claude.ts`) กับ git repository จริงที่มี bare remote ในเครื่อง `TEST_DATABASE_URL=postgres://…` รันชุดเทสต์ของเซิร์ฟเวอร์บน Postgres

## ข้อความบนหน้าจอ

ข้อความทั้งหมดในเว็บแอปมาจาก catalog ใน `apps/web/src/app/core/i18n/`: ภาษาอังกฤษ (`en/` หนึ่งไฟล์ต่อหน้า) เป็นต้นฉบับ component อ่านด้วย `t = inject(I18n).t` เช่น `t('board.newCard')` หรือ `t('review.count', { count })` key ถูกตรวจ type และรูปพหูพจน์ผ่าน `Intl.PluralRules` ฟอร์ม คอลัมน์ตาราง วันที่ ระยะเวลา เงิน (`@20baht/std/formats`) และข้อความตรวจสอบของไลบรารีเป็นไปตาม locale ส่วน output ของเซิร์ฟเวอร์ (alert, สรุป run, ข้อความ error) ไม่ถูกแปล

ถ้าจะเพิ่มภาษา ให้เขียน catalog ที่มีรูปร่างเหมือน `en/` (`ShapeOf<typeof en>` ถ้าขาด key บิลด์จะล้มเหลว) แล้วเพิ่มใน `CATALOGS` และ `ENGINE_LOCALE` ใน `i18n.service.ts` จากนั้นจะปรากฏใน **Settings → This machine → Language**
