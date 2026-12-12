---
title: HTTP API
description: REST API ใต้ /api เอกสาร OpenAPI และการยืนยันตัวตน
---

เว็บแอปใช้ HTTP API ใต้ `/api` เอกสาร OpenAPI อยู่ที่ `/openapi/json`

ทุก request ต้องมี API token เป็น `Authorization: Bearer <token>` (`kammacron token` แสดงให้) หรือ cookie ของ session เว็บ `kammacron open` ล็อกอินเบราว์เซอร์ในเครื่องด้วยรหัสใช้ครั้งเดียว เบราว์เซอร์อื่นจะถาม token หนึ่งครั้ง

```sh
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:7420/api/cards?project_id=1
```

การเขียนการ์ดรับ header `Idempotency-Key` ซึ่งกันไม่ให้การลองส่งซ้ำสร้างการ์ดสองใบ

cron job รันอย่างใดอย่างหนึ่งเพียงอย่างเดียวจาก `command`, `url`, `create_card`, `playbook` หรือ `agent` (`claude` หรือ `codex` พร้อม `prompt`) ตามนิพจน์ `cron` หรือทุก `interval_minutes` ถ้าใส่ `random_minutes` เวลาของ cron แต่ละครั้งจะเปิดช่วงยาวเท่านั้น และ job รันหนึ่งครั้งในช่วง ที่นาทีซึ่งสุ่มใหม่ทุกครั้ง (`"cron":"0 9 * * *","random_minutes":240` คือเวลาใดเวลาหนึ่งระหว่าง 09:00 ถึง 13:00) ส่วน `fallback_agent` ของ job แบบ agent (agent อีกตัว) จะรันแทนขณะที่ `agent` ชนขีดจำกัดการใช้งานหรือยังไม่ได้ sign in และ `leftover` (`{"window":"short","left":0.3,"within_minutes":60}`) ทำให้ job รันเฉพาะตอนที่ช่วงโควตายังเหลือไม่น้อยกว่านั้นและจะรีเซ็ตภายในเวลานั้น:

```sh
curl -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"name":"hourly codex","agent":"codex","prompt":"Take one auto-pilot card, do it, and write the result on the card.","use_board":true,"cron":"0 * * * *"}' \
  http://127.0.0.1:7420/api/projects/1/schedules
```

route ที่ทำเครื่องหมายว่าเป็น tool ก็เปิดผ่าน MCP ด้วย (ดู [agent และ MCP](/th/guides/mcp/))
