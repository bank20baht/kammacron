---
title: ตัวแปรสภาพแวดล้อม
description: ค่าที่ kammacron อ่านจาก environment
---

| Variable                                               | ทำอะไร                                                                                           |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `KAMMACRON_PORT`, `PORT`                               | port (7420)                                                                                      |
| `KAMMACRON_HOST`                                       | address ที่ bind (127.0.0.1)                                                                       |
| `KAMMACRON_DATA_DIR`                                   | โฟลเดอร์ข้อมูล (`~/.kammacron`)                                                                     |
| `DATABASE_URL`                                         | URL ของ Postgres ถ้าไม่ตั้ง ใช้ PGlite ในโฟลเดอร์ข้อมูล                                                  |
| `KAMMACRON_PUBLIC_URL`                                 | ที่อยู่ `https://` สาธารณะ ใช้แทนค่าที่บันทึกใน Settings                                                   |
| `KAMMACRON_CLAUDE_BIN`                                 | ไฟล์ที่รันได้ของ `claude` (`claude`)                                                                  |
| `KAMMACRON_CODEX_BIN`                                  | ไฟล์ที่รันได้ของ `codex` สำหรับ Codex cron job (`codex`)                                               |
| `KAMMACRON_PASS_ENV`                                   | ชื่อตัวแปรเพิ่มเติมที่ส่งต่อให้ run คั่นด้วยจุลภาค (`NODE_OPTIONS`)                                             |
| `KAMMACRON_WEB_DIR`                                    | เสิร์ฟเว็บแอปจากโฟลเดอร์นี้                                                                            |
| `KAMMACRON_MIGRATIONS`                                 | ที่เก็บ migration ของฐานข้อมูล (binary แตกไฟล์ให้เอง)                                                   |
| `KAMMACRON_TRUSTED_PROXY`                              | header ที่ tunnel ใส่ที่อยู่ของผู้เรียก หรือจำนวน proxy ([การเข้าถึงจากภายนอก](/th/guides/remote/))           |
| `KAMMACRON_NO_UPDATE_CHECK`                            | ตั้งเป็น `1` เพื่อปิดการตรวจรุ่นใหม่รายวัน                                                                 |
| `KAMMACRON_SLACK_WEBHOOK`, `KAMMACRON_DISCORD_WEBHOOK` | webhook ของ Slack หรือ Discord ที่รับ[การแจ้งเตือน](/th/guides/notifications/)ทุกครั้ง                    |
| `KAMMACRON_TELEGRAM_TOKEN`, `KAMMACRON_TELEGRAM_CHAT`  | token ของ Telegram bot และ chat ที่จะส่งถึง ต้องตั้งทั้งคู่                                                 |
| `KAMMACRON_LINE_TOKEN`, `KAMMACRON_LINE_TO`            | token ของ LINE channel และผู้รับ ต้องตั้งทั้งคู่                                                           |
| `CLAUDE_CONFIG_DIR`, `CODEX_HOME`                      | โฟลเดอร์ของ Claude Code และ Codex (`~/.claude`, `~/.codex`) ที่ใช้อ่าน agent, session และ usage limit |
| `KAMMACRON_PROJECT`                                    | โปรเจกต์ที่คำสั่ง CLI ใช้เมื่อไม่ได้ระบุ `--project`                                                        |
| `NO_COLOR`                                             | CLI แสดงผลแบบไม่มีสี                                                                                |

run ได้ environment ที่สะอาด มีเพียง `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_ALL`, `TMPDIR`, `TERM`, `SSH_AUTH_SOCK`, `PATH` ของ worker และตัวแปรที่ `KAMMACRON_PASS_ENV` ระบุ API key และ token จะไม่ถูกส่งต่อ เว้นแต่คุณระบุชื่อไว้ที่นั่น ค่าของตัวแปรที่ชื่อเหมือนความลับ (`TOKEN`, `KEY`, `SECRET`, `PASSWORD`) จะถูกปิดบังใน output ของ run

## ตัวแปรของบริการเบื้องหลัง

ไฟล์บริการที่ `setup` และ `install-service` เขียนตั้ง `PATH` และ `HOME` ให้ ถ้าต้องการตัวแปรอื่น ให้เพิ่มในไฟล์นั้นเอง: `~/Library/LaunchAgents/dev.kammacron.server.plist` บน macOS (ใต้ `EnvironmentVariables`) หรือ `~/.config/systemd/user/kammacron.service` บน Linux (บรรทัด `Environment=` หรือ `EnvironmentFile=`) เมื่อรัน `setup` หรือ `install-service` ซ้ำ ตัวแปรเหล่านี้ยังอยู่ และระบบจะแสดงชื่อตัวแปรที่เก็บไว้ ส่วน `update` ไม่แตะไฟล์นี้ ไฟล์นี้อ่านได้เฉพาะบัญชีของคุณ
