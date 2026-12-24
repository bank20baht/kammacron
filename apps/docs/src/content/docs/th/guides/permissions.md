---
title: สิทธิ์และความปลอดภัย
description: รายการที่อนุญาตในทุก step ของ Claude และสิ่งที่ปฏิเสธเสมอ
sticker: shield
---

ตั้งสิทธิ์ของ Claude ที่ **Settings → Projects** เลือกโปรเจกต์แล้วเปิด **Permissions** หากงานขึ้น **Denied** ให้ดูคำสั่งที่ถูกปฏิเสธใน **Runs** แล้วกด **Open project permissions**

**ใช้เฉพาะโปรเจกต์ที่ไว้ใจ** คำสั่งใน Playbook รันตามที่เขียนด้วยสิทธิ์ผู้ใช้ของคุณ แม้แต่คำสั่งทดสอบก็รันโค้ดของโปรเจกต์ได้ หากต้องการแยกสิทธิ์ ให้ใช้บัญชีอื่น คอนเทนเนอร์ หรือเครื่องเสมือน

## สิทธิ์ของ Claude

- อ่านและแก้ไฟล์ในโปรเจกต์และอ่านไฟล์แนบ หากต้องใช้นอกโฟลเดอร์ ให้ระบุเส้นทาง เช่น `Read(//home/me/shared/**)` หรือ `Edit(//home/me/worktrees/**)`
- ใช้ MCP ของ kammacron และเซิร์ฟเวอร์ที่เปิดไว้จาก `.mcp.json`
- เพิ่มคำสั่งที่จำเป็นใน **Allowed Bash commands** เช่น `Bash(bun run test:*)` หรือเพิ่มเฉพาะขั้นตอนใน Playbook
- เปิดเครื่องมือเว็บเพื่อใช้ `WebSearch` และ `WebFetch`

<details>
<summary>คำสั่ง Git ที่อนุญาต รวมถึง push</summary>

`status`, `diff`, `log`, `show`, `add`, `commit`, `fetch`, `pull`, `push`, `rebase`, `merge`, `cherry-pick`, `revert`, `restore`, `checkout`, `switch`, `branch`, `worktree`, `tag`, `rev-parse`, `stash`, `merge-base`, `ls-files`, `blame`, `mv`, `rm`

</details>

## ปฏิเสธเสมอ

คำสั่งที่ทำให้งานหายได้ ไม่ว่าโปรเจกต์จะอนุญาตอะไร: force push (`--force`, `-f`, `--force-with-lease`, refspec ที่ขึ้นต้นด้วย `+`), การลบ branch บน remote (`git push --delete`, `-d`, refspec แบบ `:branch`), `git push --mirror`, การระบุโปรแกรมในคำสั่ง (`--exec`, `--receive-pack`, `--upload-pack` ตอน push, fetch หรือ pull), `--no-verify` กับคำสั่ง Git ใดก็ตาม, `git commit -n`, `git reset --hard`, `git clean`, `git filter-branch`, `git branch -D`, `git config`, `git remote` และ `git -c`

กฎ Git ตรวจจากข้อความคำสั่งเท่านั้น ระบบไม่ตรวจปลายทางของ push หรือย้อนการแก้ไขให้ ควรตรวจผลก่อนเผยแพร่

## การตั้งค่าที่ใช้

Claude ใช้ `--allowedTools` และ `--disallowedTools` พร้อมการตั้งค่าจาก `~/.claude` โดยไม่โหลด settings, hook หรือ skill ของโปรเจกต์โดยอัตโนมัติ

ระบบอ่าน `CLAUDE.md`, `.claude/CLAUDE.md` และ `.claude-worker/prompt.md` ที่ระดับโปรเจกต์ โดยไม่ตาม `@file` หรืออ่าน `CLAUDE.md` ในโฟลเดอร์ย่อย

ใช้ `kammacron pause` เพื่อหยุดรับงานใหม่ทุกโปรเจกต์ เพิ่ม `--stop-running` เพื่อขอหยุดงานที่กำลังทำด้วย
