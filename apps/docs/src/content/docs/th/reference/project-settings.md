---
title: ตั้งค่าโปรเจกต์
description: ทุกการตั้งค่าของโปรเจกต์ พร้อมค่าเริ่มต้น
---

เปิด **Settings → Projects** แล้วเลือกโปรเจกต์

## ทั่วไป

| ตัวเลือก                           | ค่าเริ่มต้น | ทำอะไร                             |
| -------------------------------- | ------- | ---------------------------------- |
| Name                             |         | ชื่อที่แสดงบนบอร์ด                      |
| Run this project on its schedule | off     | เปิดให้ worker รับการ์ดตามรอบ          |
| Directory                        | empty   | โฟลเดอร์ที่รันงาน เว้นว่างหากใช้เฉพาะบอร์ด |

**Check the directory** รายงานว่าไดเรกทอรีมีอยู่ไหม branch ของ git และพบไฟล์ใดใน `CLAUDE.md`, `.claude/CLAUDE.md` และ `.claude-worker/prompt.md`

## Playbook

เริ่มต้นด้วย Claude หนึ่งขั้นตอน ดูวิธีเพิ่มขั้นตอนใน [Playbook](/th/guides/playbook/)

## Worker และขีดจำกัด

| ตัวเลือก                | ค่าเริ่มต้น       | ทำอะไร                                                  |
| --------------------- | ------------- | ------------------------------------------------------- |
| Mode                  | Watch (เว็บ)   | `autopilot` ตัดสินใจเรื่องที่ย้อนกลับได้เอง `watch` ถามเมื่อไม่แน่ใจ |
| Check every (minutes) | 30            | ตรวจการ์ดทุกกี่นาที                                          |
| Cards per round       | 3             | จำนวนการ์ดสูงสุดต่อรอบ                                      |
| Max turns per card    | 60            | `--max-turns` สำหรับขั้นตอนที่ไม่ได้ระบุค่า                      |
| Model                 | Claude Code's | `--model` สำหรับขั้นตอนที่ไม่ได้ระบุค่า                          |

## Permissions

| ตัวเลือก                                     | ค่าเริ่มต้น | ทำอะไร                                              |
| ------------------------------------------ | ------- | --------------------------------------------------- |
| Allowed Bash commands                      | none    | pattern `Bash(…)` เพิ่มเติม เช่น `Bash(bun run test:*)` |
| WebSearch and WebFetch                     | off     | อนุญาต `WebSearch` และ `WebFetch`                    |
| MCP servers from the directory's .mcp.json | none    | เซิร์ฟเวอร์ที่ Claude ใช้ได้ หากแก้ไฟล์ให้บันทึกการตั้งค่าอีกครั้ง    |

## ขั้นสูง

| ตัวเลือก                 | ค่าเริ่มต้น | ทำอะไร                   |
| ---------------------- | ------- | ------------------------ |
| Extra rules for Claude | empty   | เพิ่มกฎให้ทุกขั้นตอนของ Claude |

**Schedules** แสดงและเพิ่ม cron job ของโปรเจกต์ เหมือนหน้า **Cron jobs** (ดู [cron job และปฏิทิน](/th/guides/schedules/))
