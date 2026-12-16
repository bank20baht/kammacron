---
title: การแจ้งเตือน
description: kammacron บอกอะไรคุณ และบอกที่ไหน
sticker: mailbox-thai
---

กด **กระดิ่ง** ในแอปเพื่อดูงานที่ล้มเหลว การ์ดรอตรวจ โปรเจกต์ที่หยุดพัก หรือปัญหาการเข้าสู่ระบบและการตั้งค่า

ไปที่ **Settings → Access & notifications** เพื่อเลือกช่องทางสำหรับเรื่องเร่งด่วน

- **Desktop notifications** เปิดไว้ตามค่าเริ่มต้นบน macOS (`osascript`) และ Linux (`notify-send`)
- **Webhook URL** ใส่ปลายทางที่รับ JSON ผ่าน `POST` ได้ เช่น Slack โดยข้อความอยู่ในช่อง `text`

## ตัวอย่างข้อความที่ส่ง

```json
{
  "text": "*#12 needs review*\nDemo app: Fix login redirect loop",
  "title": "#12 needs review",
  "message": "Demo app: Fix login redirect loop",
  "source": "kammacron"
}
```
