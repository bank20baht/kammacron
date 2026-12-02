---
title: Agent และ MCP
description: บอร์ดในรูปแบบเครื่องมือ MCP สำหรับ Claude Code, Codex, Claude Desktop และ claude.ai
sticker: key
---

kammacron เปิด MCP server ที่ `/mcp` worker ใช้มันในทุก run และคุณก็ใช้ได้เช่นกัน เช่นวางแผนกับ Claude Code แล้วให้มันเขียนการ์ด

## Claude Code

`kammacron token` พิมพ์คำสั่งที่ต้องรัน พร้อม API token ของคุณ:

```sh
claude mcp add --transport http kammacron http://127.0.0.1:7420/mcp --header "Authorization: Bearer …"
```

`--scope project` เขียน server ลงใน `.mcp.json` ของรีโพ หากไม่อยากให้ token อยู่ในไฟล์นั้น ใช้ `${KAMMACRON_TOKEN}` ซึ่ง Claude Code อ่านจาก environment (ดู [โปรเจกต์จริงตั้งแต่ต้นจนจบ](/th/start/walkthrough/)):

```sh
export KAMMACRON_TOKEN=$(jq -r .api_token ~/.kammacron/secrets.json)
claude mcp add --scope project --transport http kammacron http://127.0.0.1:7420/mcp \
  --header 'Authorization: Bearer ${KAMMACRON_TOKEN}'
```

## Claude Desktop และ claude.ai

สองตัวนี้เชื่อมต่อผ่าน OAuth ซึ่งต้องใช้ที่อยู่แบบ `https://` ให้วาง tunnel ไว้ข้างหน้า ตั้ง **Public URL** ใน Settings แล้วรีสตาร์ท (ดู [เข้าถึงจากที่อื่น](/th/guides/remote/))

## เครื่องมือ

| เครื่องมือ         | ทำอะไร                                                |
| --------------- | ----------------------------------------------------- |
| `list_projects` | โปรเจกต์ที่การ์ดสังกัด                                      |
| `list_cards`    | ค้นการ์ดตามโปรเจกต์ สถานะ tag หรือข้อความ                  |
| `get_card`      | การ์ดพร้อมความคิดเห็น สิ่งที่รออยู่ run ล่าสุด และไฟล์แนบ          |
| `create_cards`  | สร้างการ์ด การ์ดในชุดเดียวกันรอกันได้ด้วย ref                  |
| `update_card`   | แก้ title, body, tags, human, priority หรือ waits_on    |
| `move_card`     | ย้ายไป todo, doing, review หรือ done (review ต้องมีเหตุผล) |
| `add_comment`   | แสดงความคิดเห็นในการ์ด                                   |
| `archive_card`  | archive การ์ด (ไม่มีการลบ)                               |
| `upload_image`  | อัปโหลดภาพ แล้วนำ Markdown ที่ได้ไปวางใน body หรือความคิดเห็น |
| `get_run`       | สรุป ข้อผิดพลาด สิทธิ์ที่ถูกปฏิเสธ และ 200 event ล่าสุดของ run    |
| `get_calendar`  | cron job พร้อม run ถัดไป และ run ในช่วงเวลาที่เลือก         |

## token ของ worker เอง

แต่ละ run ได้ token `/mcp` ของตัวเอง ซึ่งหมดอายุเมื่อ run จบ รอบของ worker เขียนได้เฉพาะการ์ดที่กำลังทำ cron job ของ agent ไม่มีการ์ด และเขียนได้เฉพาะการ์ดในโปรเจกต์ของมันเอง มีแต่คนเท่านั้นที่ปิด review ได้
