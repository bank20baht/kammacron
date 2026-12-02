---
title: ติดตั้ง
description: 'สิ่งที่ kammacron ต้องใช้ และสามวิธีรัน'
sticker: terminal
---

kammacron ต้องใช้ [Bun](https://bun.sh) 1.3 ขึ้นไป และสิ่งที่คำสั่งของคุณต้องใช้ ถ้าใช้ step ของ Claude ต้องมี [Claude Code](https://claude.com/claude-code) ที่ล็อกอินด้วยผู้ใช้เดียวกันด้วย

## ลองใช้

```sh
bunx kammacron start
```

คำสั่งนี้เปิดเว็บแอปที่ [http://127.0.0.1:7420](http://127.0.0.1:7420) เก็บข้อมูลไว้ใน `~/.kammacron` และพิมพ์ลิงก์ล็อกอินออกมา ลิงก์ใช้ได้ครั้งเดียว ภายใน 10 นาที หลังจากนั้น `kammacron open` จะล็อกอินเบราว์เซอร์ให้ หยุดด้วย Ctrl+C

## ให้รันค้างไว้

```sh
bun add -g kammacron && kammacron setup
```

`setup` ติดตั้งเซอร์วิส (launchd บน macOS, `systemd --user` บน Linux) รอจนเซอร์วิสตอบ แล้วเปิดเว็บแอปที่ล็อกอินแล้ว ถ้าไม่พบ `git` หรือ `claude` ใน `PATH` จะมีคำเตือน

- เซอร์วิสจำ `PATH` ของ shell คุณไว้ ถ้า `PATH` เปลี่ยน ให้รัน `setup` ใหม่
- ตอนว่างใช้ประมาณ 210 MB การเริ่มครั้งแรกที่สร้างฐานข้อมูลจะใช้ประมาณ 1.1 GB ชั่วครู่
- port คือ 7420 ใช้ `kammacron setup --port 7421` เพื่อเปลี่ยน และ `setup` ที่ไม่มี `--port` จะกลับไปใช้ 7420
- หยุด `kammacron start` ที่รันอยู่ก่อน เพราะมันถือข้อมูลอยู่
- `kammacron uninstall-service` ลบเซอร์วิสและเก็บข้อมูลไว้ `kammacron install-service` ติดตั้งเซอร์วิสโดยไม่รอและไม่เปิดอะไร

## แอปบน Dock หรือ taskbar

เว็บแอปติดตั้งเป็น PWA ได้ มีหน้าต่างและไอคอนของตัวเอง ใน Chrome หรือ Edge ใช้ไอคอนติดตั้งในแถบที่อยู่ ใน Safari (macOS 14+) ใช้ _File_ → _Add to Dock_ เบราว์เซอร์ติดตั้งได้เฉพาะจาก `127.0.0.1`, `localhost` หรือ https ถ้า kammacron ไม่ได้รันอยู่ หน้าต่างจะบอก

## ไฟล์เดียว

จาก clone รัน `bun run compile` จะได้ `dist/bin/kammacron-<os>-<arch>` ที่มีเซิร์ฟเวอร์ เว็บแอป และ migration อยู่ข้างใน

## อัปเดต

`kammacron start` และ `kammacron status` จะบอกเมื่อมีรุ่นใหม่ รัน `kammacron update` เพื่อติดตั้ง (สำหรับตัวที่ติดตั้งด้วย `bun add -g`) และรีสตาร์ตเซอร์วิส kammacron ถาม `registry.npmjs.org` วันละครั้ง ตั้ง `KAMMACRON_NO_UPDATE_CHECK=1` เพื่อปิด (ตั้งก่อน `setup`)

ต่อไป: [ขั้นตอนแรก](/th/start/first-steps/)
