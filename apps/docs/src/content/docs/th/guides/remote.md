---
title: เข้าถึงจากที่อื่น
description: tunnel, allowed hosts, public URL สำหรับ OAuth และ header ที่อยู่ของ proxy
sticker: tunnel
---

kammacron bind ที่ `127.0.0.1` ทุกเบราว์เซอร์ต้องลงชื่อเข้าใช้ ด้วย `kammacron open` บนเครื่องเดียวกัน หรือด้วย API token จากที่อื่น หากจะเข้าจากอุปกรณ์อื่น:

1. วาง tunnel (Cloudflare Tunnel, Tailscale, ngrok…) ไว้หน้า port 7420
2. เพิ่ม host ของ tunnel ใน **Settings → Access & notifications → Allowed hosts** host อื่นถูกปฏิเสธ
3. เปิดที่อยู่นั้น แล้วใส่ API token ครั้งเดียว (`kammacron token` แสดงให้)

สำหรับ **claude.ai** และ **Claude Desktop** ให้ตั้ง **Public URL** (หรือ `KAMMACRON_PUBLIC_URL`) เป็นที่อยู่ `https://` ของ tunnel แล้วรีสตาร์ท จากนั้น `/mcp` จะใช้ OAuth และหน้า consent ต้องมี session ของคุณ OAuth client เข้าถึงได้เฉพาะเครื่องมือ MCP **Settings → Rotate token** ตัดการเชื่อมต่อทั้งหมด

ผู้เรียกที่ผ่าน tunnel ใช้ rate limit เดียวกันบน endpoint ของ OAuth หากอยู่หลัง proxy ที่เขียน header เอง ให้ตั้ง `KAMMACRON_TRUSTED_PROXY` เป็น header ที่มีที่อยู่ของผู้เรียก (`cf-connecting-ip` สำหรับ Cloudflare Tunnel) หรือเป็นจำนวน proxy ที่ต่อท้าย `X-Forwarded-For`
