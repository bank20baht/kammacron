---
title: Agent และ MCP
description: บอร์ดในรูปแบบเครื่องมือ MCP สำหรับ Claude Code, Codex, Claude Desktop และ claude.ai
sticker: key
---

งานที่ตั้งผ่าน kammacron เชื่อมบอร์ดให้อยู่แล้ว ทำตามขั้นตอนนี้เมื่อต้องการใช้บอร์ดจาก Claude Code โดยตรง

## เชื่อม Claude Code

1. เปิดเทอร์มินัลในโฟลเดอร์โปรเจกต์ รัน `bunx kammacron token` แล้วคัดลอกคำสั่ง `claude mcp add` ที่แสดงออกมารันในเครื่อง
2. เปิด `claude` แล้วใช้ `/mcp` ตรวจว่ามี `kammacron`
3. ลองพิมพ์ “แสดงการ์ดใน To do ของโปรเจกต์นี้”

**เก็บ token เป็นความลับ** อย่าใส่ลงในไฟล์ที่แชร์หรือ commit เข้า Git

<details>
<summary>ตั้งค่าระดับโปรเจกต์ด้วยตัวแปรสภาพแวดล้อม</summary>

ถ้ามี `jq` และใช้โฟลเดอร์ข้อมูลเริ่มต้น ให้ใช้วิธีนี้แทนขั้นแรก ไฟล์ `.mcp.json` จะเก็บแค่ชื่อตัวแปร รันบรรทัด `export` ในแต่ละ shell ที่ใช้เปิด Claude Code

```sh
export KAMMACRON_TOKEN=$(jq -r .api_token ~/.kammacron/secrets.json)
claude mcp add --scope project --transport http kammacron http://127.0.0.1:7420/mcp \
  --header 'Authorization: Bearer ${KAMMACRON_TOKEN}'
```

</details>

## Claude Desktop และ claude.ai

สองตัวนี้เชื่อมต่อผ่าน OAuth ซึ่งต้องใช้ที่อยู่แบบ `https://` ให้วาง tunnel ไว้ข้างหน้า ตั้ง **Public URL** ใน Settings แล้วรีสตาร์ท (ดู [เข้าใช้จากเครื่องอื่น](/th/guides/remote/))

## เครื่องมือ

| เครื่องมือ         | ทำอะไร                                                       |
| --------------- | ------------------------------------------------------------ |
| `list_projects` | โปรเจกต์ที่การ์ดสังกัด                                             |
| `list_cards`    | ค้นการ์ดตามโปรเจกต์ สถานะ tag หรือข้อความ                         |
| `get_card`      | การ์ดพร้อมความคิดเห็น สิ่งที่รออยู่ run ล่าสุด และไฟล์แนบ                 |
| `create_cards`  | สร้างการ์ด การ์ดในชุดเดียวกันรอกันได้ด้วย ref                         |
| `update_card`   | แก้ title, body, tags, human, priority หรือ waits_on           |
| `move_card`     | ย้ายไป todo, doing (คือการรับการ์ด), review (ต้องมีเหตุผล) หรือ done |
| `add_comment`   | แสดงความคิดเห็นในการ์ด                                          |
| `archive_card`  | archive การ์ด (ไม่มีการลบ)                                      |
| `upload_image`  | อัปโหลดภาพ แล้วนำ Markdown ที่ได้ไปวางใน body หรือความคิดเห็น        |
| `get_run`       | สรุป ข้อผิดพลาด สิทธิ์ที่ถูกปฏิเสธ และ 200 event ล่าสุดของ run           |
| `get_calendar`  | cron job พร้อม run ถัดไป และ run ในช่วงเวลาที่เลือก                |

## การ์ดหนึ่งใบมีคนรับได้คนเดียว

การย้ายการ์ดจาก **To do** ไป **Doing** คือการรับการ์ดใบนั้น ถ้าการ์ดอยู่ใน Doing แล้ว `move_card` จะปฏิเสธและบอกว่า run ไหนถืออยู่ Claude Code ที่คุณเปิดเองกับ cron job จึงรับการ์ดใบเดียวกันซ้อนกันไม่ได้

- **cron job ของ agent** รับได้เฉพาะการ์ดที่มีแท็ก `auto-pilot` ไม่ใช่ของ **Human** และไม่ได้รอการ์ดที่ยังไม่เสร็จ
- **MCP client ของคุณเอง** รับการ์ดใบไหนก็ได้ใน To do ถ้าจะทำการ์ดที่เสร็จแล้วอีกครั้ง ให้ย้ายกลับ To do ก่อน
- **ตัวคุณเอง** ยังย้ายการ์ดไปช่องไหนก็ได้ผ่านเว็บหรือ CLI ถ้าย้ายเข้า Doing และโปรเจกต์ตั้ง [`rule set doing`](/reference/cli/#webhooks-and-rules) ไว้ agent ของงานนั้นรับการ์ดต่อได้

การ์ดที่ client ของคุณรับไว้จะอยู่ใน Doing จนกว่าจะมีคนย้าย ถ้าเปิด [worker ของโปรเจกต์](/th/guides/worker/) การ์ดที่ไม่มี run และไม่มีใครแก้นาน 60 นาที (ปรับได้ที่ **Settings → Worker**) จะมี alert หนึ่งครั้งพร้อมชื่อการ์ด ถ้าไม่มีใครทำอยู่ ให้ย้ายกลับไป To do การ์ดที่เจ้าของเป็น **Human** จะไม่มี alert

## token ของ worker เอง

แต่ละ run ได้ token `/mcp` ของตัวเอง ซึ่งหมดอายุเมื่อ run จบ รอบของ worker เขียนได้เฉพาะการ์ดที่กำลังทำ cron job ของ agent ไม่มีการ์ด และเขียนได้เฉพาะการ์ดในโปรเจกต์ของมันเอง ทั้งสองแบบสร้างการ์ดได้เฉพาะในโปรเจกต์ของตัวเอง มีแต่คนเท่านั้นที่ปิด review ได้
