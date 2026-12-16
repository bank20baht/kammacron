---
title: ติดตั้ง
description: เปิด kammacron ด้วย Bun บน macOS หรือ Linux แล้วเข้าสู่ระบบ
sticker: terminal
---

ใช้ **macOS หรือ Linux** กับ [Bun](https://bun.sh) **1.3 ขึ้นไป** เริ่มได้โดยไม่ต้องติดตั้ง Claude หรือ Codex

## ลองใช้งาน

```sh
bunx kammacron start
```

เปิด **ลิงก์เข้าสู่ระบบ** ที่แสดงในเทอร์มินัล ลิงก์ใช้ได้ครั้งเดียวภายใน 10 นาที เปิดเทอร์มินัลทิ้งไว้แล้ว[ลองรันงานแรก](/th/start/first-steps/)

- ถ้าลิงก์หมดอายุ ให้เปิดเทอร์มินัลอีกหน้าต่างแล้วรัน `bunx kammacron open`
- กด **Ctrl+C** เพื่อหยุด ข้อมูลยังอยู่ที่ `~/.kammacron`

## ให้รันเบื้องหลัง

กด **Ctrl+C** เพื่อหยุดตัวที่ลองใช้ก่อน แล้วติดตั้งบริการด้วยคำสั่งนี้

```sh
bun add -g kammacron && kammacron setup
```

`setup` เปิดเว็บที่ [127.0.0.1:7420](http://127.0.0.1:7420) และเข้าสู่ระบบให้ บริการจะเริ่มเองเมื่อคุณล็อกอินเข้าเครื่อง

| สิ่งที่ต้องการ            | คำสั่ง                          |
| -------------------- | ----------------------------- |
| เปิดเว็บ               | `kammacron open`              |
| เปลี่ยนพอร์ต            | `kammacron setup --port 7421` |
| อัปเดตและรีสตาร์ต       | `kammacron update`            |
| ถอนบริการและเก็บข้อมูลไว้ | `kammacron uninstall-service` |

<details>
<summary>ตั้งค่าบริการและการตรวจอัปเดต</summary>

- macOS ใช้ launchd ส่วน Linux ใช้ `systemd --user` ถ้าเปลี่ยน `PATH` ให้รัน `setup` อีกครั้ง หากไม่ใส่ `--port` พอร์ตจะกลับเป็น 7420
- เผื่อหน่วยความจำประมาณ 1.1 GB ตอนเริ่มครั้งแรก และ 210 MB ตอนว่าง
- ใช้ `kammacron install-service` เพื่อติดตั้งโดยไม่เปิดเบราว์เซอร์
- หากต้องการปิดการตรวจอัปเดตรายวันจาก npm ให้ตั้ง `KAMMACRON_NO_UPDATE_CHECK=1` ก่อนรัน `setup`

</details>

<details>
<summary>เพิ่มไอคอนบน Dock หรือแถบงาน และสร้างไฟล์สำหรับรัน</summary>

- **Chrome หรือ Edge** — กดไอคอนติดตั้งในแถบที่อยู่เมื่อเปิดผ่าน localhost, 127.0.0.1 หรือ HTTPS
- **Safari บน macOS 14+** — เลือก **File → Add to Dock**
- **สร้างจากซอร์สโค้ด** — รัน `bun run compile` ในโฟลเดอร์ของ kammacron จะได้ `dist/bin/kammacron-<os>-<arch>`

</details>
