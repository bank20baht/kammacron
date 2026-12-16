---
title: เข้าใช้จากเครื่องอื่น
description: tunnel, allowed hosts, public URL สำหรับ OAuth และ header ที่อยู่ของ proxy
sticker: tunnel
---

บนเครื่องที่รัน kammacron ใช้ `bunx kammacron open` หากใช้เครื่องอื่น ให้ทำตามขั้นตอนนี้

1. ตั้ง tunnel แบบ HTTPS ไปยัง `127.0.0.1:7420`
2. ใส่ชื่อโฮสต์ของ tunnel ใน **Settings → Access & notifications → Allowed hosts**
3. เปิด URL จากเครื่องอื่น แล้วเข้าสู่ระบบด้วย API token จาก `bunx kammacron token` เก็บ token เป็นความลับ

## เชื่อม Claude Desktop หรือ claude.ai

ตั้ง **Public URL** หรือ `KAMMACRON_PUBLIC_URL` เป็น URL ของ tunnel แล้วรีสตาร์ต เข้าสู่ระบบเพื่ออนุมัติ OAuth ที่ `/mcp` แอปจะใช้ได้เฉพาะเครื่องมือ MCP กด **Settings → MCP → Rotate token** เพื่อตัดการเชื่อมต่อทั้งหมด

## กรณีใช้ proxy

ผู้เรียกที่ผ่าน tunnel ใช้ rate limit เดียวกันบน endpoint ของ OAuth หากอยู่หลัง proxy ที่เขียน header เอง ให้ตั้ง `KAMMACRON_TRUSTED_PROXY` เป็น header ที่มีที่อยู่ของผู้เรียก (`cf-connecting-ip` สำหรับ Cloudflare Tunnel) หรือเป็นจำนวน proxy ที่ต่อท้าย `X-Forwarded-For`
