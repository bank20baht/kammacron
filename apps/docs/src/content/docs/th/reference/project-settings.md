---
title: ตั้งค่าโปรเจกต์
description: ทุกการตั้งค่าของโปรเจกต์ พร้อมค่าเริ่มต้น
---

อยู่ที่ **Settings → Projects → (a project)**

## ทั่วไป

| Setting                          | Default | ทำอะไร                                                            |
| -------------------------------- | ------- | ----------------------------------------------------------------- |
| Name                             |         | ชื่อที่แสดงบนบอร์ด                                                     |
| Run this project on its schedule | off     | round ของโปรเจกต์จะหยิบการ์ด `auto-pilot` (cron job รันได้โดยไม่ต้องเปิด) |
| Directory                        | empty   | ที่ที่ run ทำงาน (จะเป็น git หรือไม่ก็ได้) ถ้าว่าง: เป็นบอร์ดที่ไม่มี worker       |

**Check the directory** รายงานว่าไดเรกทอรีมีอยู่ไหม branch ของ git และพบไฟล์ใดใน `CLAUDE.md`, `.claude/CLAUDE.md` และ `.claude-worker/prompt.md`

## Playbook

ค่าเริ่มต้นคือ step ของ Claude หนึ่ง step ตัวเลือกของ step ดูที่ [playbook](/th/guides/playbook/)

## Worker และขีดจำกัด

| Setting               | Default       | ทำอะไร                                                  |
| --------------------- | ------------- | ------------------------------------------------------- |
| Mode                  | autopilot     | `autopilot` ตัดสินใจเรื่องที่ย้อนกลับได้เอง `watch` ถามเมื่อไม่แน่ใจ |
| Check every (minutes) | 30            | round ของโปรเจกต์รันบ่อยแค่ไหน                              |
| Cards per round       | 3             | จำนวนการ์ดที่รันทีละใบต่อ round                               |
| Max turns per card    | 60            | `--max-turns` สำหรับ step ที่ไม่ได้ตั้งไว้                      |
| Model                 | Claude Code's | `--model` สำหรับ step ที่ไม่ได้ตั้งไว้                          |

## Permissions

| Setting                                    | Default | ทำอะไร                                                               |
| ------------------------------------------ | ------- | -------------------------------------------------------------------- |
| Allowed Bash commands                      | none    | pattern `Bash(…)` เพิ่มเติม เช่น `Bash(bun run test:*)`                  |
| WebSearch and WebFetch                     | off     | อนุญาต `WebSearch` และ `WebFetch`                                     |
| MCP servers from the directory's .mcp.json | none    | server ที่ step ของ Claude ใช้ได้ ตัวที่คำจำกัดความเปลี่ยนจะรอจนกว่าคุณบันทึกอีกครั้ง |

## ขั้นสูง

| Setting                | Default | ทำอะไร                       |
| ---------------------- | ------- | ---------------------------- |
| Extra rules for Claude | empty   | ต่อท้ายกฎของทุก step ของ Claude |

**Schedules** แสดงและเพิ่ม cron job ของโปรเจกต์ เหมือนหน้า **Cron jobs** (ดู [cron job และปฏิทิน](/th/guides/schedules/))
