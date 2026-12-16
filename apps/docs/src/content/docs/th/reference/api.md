---
title: HTTP API
description: REST API ใต้ /api เอกสาร OpenAPI และการยืนยันตัวตน
---

ดูรายการ API ที่ `/openapi/json` เว็บใช้คุกกี้เซสชัน ส่วนตัวอย่างด้านล่างใช้ API token จาก `bunx kammacron token` ตั้งค่า `TOKEN` ใน shell และเปลี่ยน `1` เป็นเลขโปรเจกต์ของคุณ

## ดูการ์ด

```sh
curl -H "Authorization: Bearer $TOKEN" \
  'http://127.0.0.1:7420/api/cards?project_id=1'
```

เมื่อเขียนการ์ด ให้ส่ง `Idempotency-Key` เดิมทุกครั้งที่ลองซ้ำเพื่อป้องกันการสร้างซ้ำ

## ตั้งเวลารันงาน

เลือก `cron` หรือ `interval_minutes` แล้วระบุงานเพียงประเภทเดียวจาก `command`, `url`, `create_card`, `playbook` หรือ `agent` (ใช้ `claude` หรือ `codex` พร้อม `prompt`)

ตัวอย่างนี้สร้างงานให้ Codex รับการ์ดทุกชั่วโมง

```sh
curl -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{
    "name": "hourly codex",
    "agent": "codex",
    "prompt": "Take one auto-pilot card and report the result on it.",
    "use_board": true,
    "cron": "0 * * * *"
  }' \
  http://127.0.0.1:7420/api/projects/1/schedules
```

## ตัวเลือกเพิ่มเติม

- `random_minutes` — ใช้ `240` กับ `0 9 * * *` เพื่อสุ่มรันวันละครั้งช่วง 09:00–13:00
- `fallback_agent` — ให้อีกตัวรับช่วงเมื่อโควตาหมดหรือเข้าสู่ระบบไม่ได้
- `leftover` — ใช้ `{"window":"short","left":0.3,"within_minutes":60}` เพื่อรันต่อเมื่อเหลือโควตาอย่างน้อย 30% และจะรีเซ็ตภายในหนึ่งชั่วโมง

เรียก API ที่ระบุเป็นเครื่องมือได้ผ่าน [MCP](/th/guides/mcp/)
