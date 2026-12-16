---
title: CLI
description: คำสั่งสำหรับเริ่มระบบ จัดการการ์ด และตั้งเวลาผ่านเทอร์มินัล
---

หลัง[ติดตั้ง](/th/start/install/) ใช้ `kammacron <คำสั่ง>` ได้เลย ถ้าแค่ทดลอง ให้ใช้ `bunx kammacron <คำสั่ง>` การติดตั้งบริการและอัปเดตต้องใช้รุ่นที่ติดตั้งถาวร

## คำสั่งที่ใช้บ่อย

| Command                                 | ทำอะไร                                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `setup`                                 | ติดตั้งบริการ รอจนตอบสนอง แล้วเปิดเว็บแอป มี `--port`, `--data-dir` รันซ้ำได้อย่างปลอดภัย                          |
| `start`                                 | รันใน foreground มี `--port` (7420), `--host` (127.0.0.1), `--data-dir` (`~/.kammacron`), `--no-worker` |
| `open`                                  | เปิดเว็บแอปในเบราว์เซอร์                                                                                  |
| `status`                                | รันอยู่หรือไม่ ที่ port ไหน หยุดพักอยู่หรือไม่ run ที่กำลังทำ และจำนวนการ์ดที่รอ review                                  |
| `pause` / `resume`                      | พักหรือเปิดรับงานใหม่ทุกโปรเจกต์ ใช้ `pause --stop-running` เพื่อขอหยุดงานที่รันอยู่ด้วย                               |
| `token`                                 | คำสั่ง `claude mcp add` พร้อม API token                                                                  |
| `install-service` / `uninstall-service` | รันเบื้องหลังตอนล็อกอิน: launchd บน macOS, `systemd --user` บน Linux พร้อม `PATH` ของคุณ                      |
| `update`                                | ติดตั้ง kammacron ตัวล่าสุดและรีสตาร์ตบริการ                                                                   |
| `version`                               | เวอร์ชันที่ติดตั้ง                                                                                           |

## ใช้บอร์ดและตั้งเวลาด้วย CLI

เปิดเซิร์ฟเวอร์ด้วย `kammacron start` หรือ `kammacron setup` ก่อน แล้วเปิดเทอร์มินัลอีกหน้าที่ไดเรกทอรีของโปรเจกต์

```sh
kammacron init demo
kammacron card add "ตรวจแผนสำรองข้อมูล" --owner human
kammacron cron explain '0 9 * * MON' --timezone Asia/Bangkok
kammacron cron add weekly --cron '0 9 * * MON' --timezone Asia/Bangkok --create-card "ตรวจข้อมูลสำรอง"
kammacron board
kammacron run list --failed --json
```

ระบบจะข้ามการสร้างการ์ดประจำสัปดาห์ถ้าการ์ดเดิมยังเปิดอยู่ ใช้ `project use demo` เพื่อเลือกโปรเจกต์ หรือระบุ `--project demo` เป็นครั้ง ๆ ไป ดูบอร์ดแบบสดด้วย `board --watch` หรือ `tui` ใช้ปุ่มลูกศรเพื่อเลื่อน กด Enter เพื่อดูรายละเอียด และกด `q` เพื่อออก

ใช้ `kammacron export > kammacron.yaml` เพื่อส่งออกตารางงาน ตรวจไฟล์ด้วย `validate` ดูการเปลี่ยนแปลงด้วย `plan` แล้วใช้ `apply` เมื่อพร้อม ระบบจับคู่ตามชื่องานในโปรเจกต์เดิมและเก็บงานที่ไม่ได้ระบุไว้ในไฟล์

ดูคำสั่งย่อยด้วย `kammacron card --help` หรือ `kammacron cron --help` และอ่าน [คู่มือ CLI ภาษาอังกฤษ](/reference/cli/) สำหรับการตั้งค่า worker, webhook, SSH, Docker และการแจ้งเตือน
