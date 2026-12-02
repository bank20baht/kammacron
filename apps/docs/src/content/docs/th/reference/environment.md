---
title: ตัวแปรสภาพแวดล้อม
description: ค่าที่ kammacron อ่านจาก environment
---

| Variable                 | ทำอะไร                                               |
| ------------------------ | ---------------------------------------------------- |
| `KAMMACRON_PORT`, `PORT` | port (7420)                                          |
| `KAMMACRON_HOST`         | address ที่ bind (127.0.0.1)                           |
| `KAMMACRON_DATA_DIR`     | โฟลเดอร์ข้อมูล (`~/.kammacron`)                         |
| `DATABASE_URL`           | URL ของ Postgres ถ้าไม่ตั้ง ใช้ PGlite ในโฟลเดอร์ข้อมูล      |
| `KAMMACRON_PUBLIC_URL`   | ที่อยู่ `https://` สาธารณะ ใช้แทนค่าที่บันทึกใน Settings       |
| `KAMMACRON_CLAUDE_BIN`   | ไฟล์ที่รันได้ของ `claude` (`claude`)                      |
| `KAMMACRON_CODEX_BIN`    | ไฟล์ที่รันได้ของ `codex` สำหรับ Codex cron job (`codex`)   |
| `KAMMACRON_PASS_ENV`     | ชื่อตัวแปรเพิ่มเติมที่ส่งต่อให้ run คั่นด้วยจุลภาค (`NODE_OPTIONS`) |
| `KAMMACRON_WEB_DIR`      | เสิร์ฟเว็บแอปจากโฟลเดอร์นี้                                |
| `KAMMACRON_MIGRATIONS`   | ที่เก็บ migration ของฐานข้อมูล (binary แตกไฟล์ให้เอง)       |

run ได้ environment ที่สะอาด มีเพียง `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_ALL`, `TMPDIR`, `TERM`, `SSH_AUTH_SOCK`, `PATH` ของ worker และตัวแปรที่ `KAMMACRON_PASS_ENV` ระบุ API key และ token จะไม่ถูกส่งต่อ เว้นแต่คุณระบุชื่อไว้ที่นั่น ค่าของตัวแปรที่ชื่อเหมือนความลับ (`TOKEN`, `KEY`, `SECRET`, `PASSWORD`) จะถูกปิดบังใน output ของ run บริการที่ `install-service` เขียนตั้งเฉพาะ `PATH` และ `HOME` ถ้าต้องการตัวแปรอื่น ให้เพิ่มในไฟล์ของบริการ
