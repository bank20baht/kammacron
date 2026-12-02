---
title: Session บนเครื่องนี้
description: ทุก session ของ Claude Code และ Codex ที่เปิดอยู่บนเครื่อง อันไหนใช้ token อันไหนดูเหมือนค้าง และ Stop
sticker: metrics
---

**Sessions** แสดงทุก session ของ Claude Code และ Codex ที่เปิดอยู่บนเครื่องนี้ ไม่ว่าใครเป็นคนเริ่ม และรีเฟรชทุกไม่กี่วินาที แต่ละ session แสดง:

- **Working** (กำลังรัน turn จึงใช้ token), **In a command** (รอคำสั่ง และใช้ต่อเมื่อคำสั่งจบ) หรือ **Idle**
- token ที่เขียนและอ่านใน 5 นาทีและ 1 ชั่วโมงล่าสุด
- วิธีจ่ายเงิน อ่านจาก environment ของ process: **Subscription** (นับรวมในขีดจำกัดของแพลน), **API key** (คิดเงินตาม token) หรือ **Cloud provider** (Bedrock, Vertex, Foundry) Codex แสดงบัญชีที่ลงชื่อเข้าใช้
- **May be stuck**: working หรือ in a command แต่ไม่มีอะไรถูกเขียนมา 15 นาที
- **kammacron run #12**: run ของ kammacron เอง การ stop มันคือการหยุด run และการ์ดของมันกลับไป To do

## Stop

**Stop** จบ process ของ session เหมือนกด Ctrl+C สองครั้ง บทสนทนายังอยู่บนดิสก์ และ `claude --resume <id>` (หรือ `codex resume <id>`) เปิดต่อได้ thread ของ Codex ในแอปเดสก์ท็อปไม่มี process ให้หยุดในแอปนั้น

**Stop the N working** จบทุก session ที่ working หรือ in a command รวมถึง run ของ kammacron หลังจากยืนยัน หากไม่ต้องการให้ kammacron เริ่มเพิ่ม ให้ **Pause** worker ด้วย ทั้งสองอย่างไม่ใช่เครื่องมือ MCP

## รู้ได้อย่างไร

kammacron อ่าน `~/.claude/sessions/`, `~/.claude/projects/`, `~/.codex/sessions/` และรายการ process โดยไม่แก้อะไรในนั้น `CLAUDE_CONFIG_DIR` และ `CODEX_HOME` เปลี่ยนที่ที่มันอ่าน ไฟล์เหล่านี้ไม่ใช่รูปแบบที่ประกาศไว้ ดังนั้นเครื่องมือเวอร์ชันใหม่อาจทำให้หน้านี้แสดงได้น้อยลง จนกว่า kammacron จะตามทัน
