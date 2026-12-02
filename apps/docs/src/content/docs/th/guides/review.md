---
title: Review
description: ทำไมการ์ดรอคุณ และสามสิ่งที่ทำกับมันได้
sticker: verified
---

การ์ดไป **Review** เมื่อคนควรเป็นผู้ตัดสิน:

- Claude ย้ายมาพร้อมเหตุผล
- step ของ playbook ล้มเหลว: เหตุผลบอกชื่อ step และท้ายของ output เป็นความคิดเห็นในการ์ด
- step ของ Claude จบโดยไม่ย้ายการ์ด หรือถึง max turns
- run ถูกหยุด หรือรันเกินเวลา stale สองครั้ง

![การ์ดที่รออยู่ใน Review พร้อมเหตุผล](../../../../assets/review.png)

![วิธี review การ์ดใน 6 ขั้น: เปิด Review, เลือกการ์ด, อ่านว่าทำไม agent ส่งมา, เลือก Send back, Approve หรือ I'll take it, บอกว่าให้แก้อะไร, ยืนยัน](../../../../assets/howto/4-review.png)

- **Send back**: Claude ลองใหม่ โดยอ่านโน้ตของคุณและสรุปของ run ก่อนหน้า
- **Approve**: การ์ด done kammacron ไม่ merge และไม่ push อะไร ให้ปล่อย branch ที่รออยู่เอง
- **I'll take it**: ตั้งการ์ดเป็น human และ worker จะไม่แตะ
