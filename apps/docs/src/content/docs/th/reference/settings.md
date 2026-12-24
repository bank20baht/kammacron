---
title: ตั้งค่าส่วนกลาง
description: การตั้งค่าที่ใช้กับทั้งการติดตั้ง
---

| Section                | Setting                  | Default       | ทำอะไร                                                                 |
| ---------------------- | ------------------------ | ------------- | ---------------------------------------------------------------------- |
| Worker                 | A run may take (minutes) | 60            | run ถูกหยุดเมื่อเกินเวลานี้ การ์ดใน Doing ที่ไม่มี run และไม่มีใครแก้นานเท่านี้จะมี alert |
| Worker                 | Runs at once             | 1             | จำนวนการ์ดที่รันพร้อมกันทุกโปรเจกต์ อย่างมากโปรเจกต์ละหนึ่งใบ                      |
| Worker                 | PATH for the worker      | the service's | ที่ที่ run หาเครื่องมือ                                                       |
| Access & notifications | Allowed hosts            | none          | host อื่นนอกจาก 127.0.0.1 ที่แอปตอบ                                        |
| Access & notifications | Webhook URL              | none          | รับ JSON POST ทุกการแจ้งเตือน                                              |
| Access & notifications | Desktop notifications    | on            | macOS และ Linux                                                        |
| Access & notifications | Public URL (a tunnel)    | none          | ที่อยู่ `https://` ของ tunnel เปิด OAuth ให้ `/mcp` (อ่านตอนเริ่ม)              |
| This machine           | Language                 | English       | ภาษาของเว็บแอป เก็บแยกตามเบราว์เซอร์                                       |

**Data** ตั้งระยะเวลาเก็บ run log, ผลลัพธ์ของ step, run, การ์ดที่ done และที่ archive แล้ว และ alert ที่อ่านแล้ว (ดู [ข้อมูลบนดิสก์](/th/reference/data/))
