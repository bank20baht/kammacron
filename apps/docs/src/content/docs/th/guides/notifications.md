---
title: การแจ้งเตือน
description: kammacron บอกอะไรคุณ และบอกที่ไหน
sticker: mailbox-thai
---

kammacron แจ้งเตือนที่กระดิ่งในแอปเมื่อมีเรื่องที่ต้องใช้คน: คำสั่งของตารางเวลาล้มเหลว, Claude ไม่ได้ลงชื่อเข้าใช้, การ์ดต้อง review, run ถูก revert, โปรเจกต์ถูก pause, รอบถูกข้าม, token ถูกปฏิเสธ หรือคำสั่ง setup ล้มเหลว

เรื่องด่วนยังส่งเป็นการแจ้งเตือนบนเดสก์ท็อป (macOS `osascript`, Linux `notify-send` เปิดไว้เป็นค่าเริ่มต้น) และส่งไปที่ webhook ที่ตั้งใน **Settings → Access & notifications** webhook รับ `POST` แบบ JSON ส่วน `text` ใช้ได้กับ hook ของ Slack และที่เข้ากันได้กับ Discord:

```json
{
  "text": "*#12 needs review*\nDemo app: Fix login redirect loop",
  "title": "#12 needs review",
  "message": "Demo app: Fix login redirect loop",
  "source": "kammacron"
}
```
