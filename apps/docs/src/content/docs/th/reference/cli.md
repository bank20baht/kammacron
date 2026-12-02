---
title: CLI
description: คำสั่งทั้งหมดของ kammacron
---

```
kammacron <command> [options]
```

| Command                                 | ทำอะไร                                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `setup`                                 | ติดตั้งบริการ รอจนตอบสนอง แล้วเปิดเว็บแอป มี `--port`, `--data-dir` รันซ้ำได้อย่างปลอดภัย                          |
| `start`                                 | รันใน foreground มี `--port` (7420), `--host` (127.0.0.1), `--data-dir` (`~/.kammacron`), `--no-worker` |
| `open`                                  | เปิดเว็บแอปในเบราว์เซอร์                                                                                  |
| `status`                                | รันอยู่หรือไม่ ที่ port ไหน หยุดพักอยู่หรือไม่ run ที่กำลังทำ และจำนวนการ์ดที่รอ review                                  |
| `pause` / `resume`                      | หยุดหรือเริ่ม worker ใหม่ทุกที่ (ปุ่มหยุดฉุกเฉิน)                                                                  |
| `token`                                 | คำสั่ง `claude mcp add` พร้อม API token                                                                  |
| `install-service` / `uninstall-service` | รันเบื้องหลังตอนล็อกอิน: launchd บน macOS, `systemd --user` บน Linux พร้อม `PATH` ของคุณ                      |
| `update`                                | ติดตั้ง kammacron ตัวล่าสุดและรีสตาร์ตบริการ                                                                   |
| `version`                               | เวอร์ชันที่ติดตั้ง                                                                                           |

```console
$ kammacron start
kammacron <version> on http://127.0.0.1:7420 (data: ~/.kammacron)

$ kammacron status
running: pid 61246, http://127.0.0.1:7420, since 2026-11-25T12:54:52.412Z
worker: on
review: 0 cards
```
