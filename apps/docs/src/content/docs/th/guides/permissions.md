---
title: สิทธิ์และความปลอดภัย
description: รายการที่อนุญาตในทุก step ของ Claude และสิ่งที่ปฏิเสธเสมอ
sticker: shield
---

kammacron ไม่เคยรัน Claude Code ด้วย `--dangerously-skip-permissions` ทุก step ของ Claude ได้รายการ `--allowedTools` และ `--disallowedTools` สิ่งที่ไม่อนุญาตจะถูกปฏิเสธและบันทึกไว้ใน run ส่วน step แบบคำสั่งของ playbook รันตามที่เขียน

## อนุญาตในทุก run

- อ่านและแก้ไฟล์ในไดเรกทอรีของโปรเจกต์ และอ่านไฟล์แนบของการ์ด หากต้องการเข้าถึงนอกไดเรกทอรี ให้อนุญาต path นั้น: `Read(//home/me/shared/**)`, `Edit(//home/me/worktrees/**)`;
- เครื่องมือ MCP ของ kammacron และ MCP server ที่โปรเจกต์เปิดไว้ (จาก `.mcp.json`);
- git: `status`, `diff`, `log`, `show`, `add`, `commit`, `fetch`, `pull`, `push`, `rebase`, `merge`, `cherry-pick`, `revert`, `restore`, `checkout`, `switch`, `branch`, `worktree`, `tag`, `rev-parse`, `stash`, `merge-base`, `ls-files`, `blame`, `mv`, `rm`;
- คำสั่ง bash ที่โปรเจกต์อนุญาต (`Bash(bun run test:*)`) และคำสั่ง Bash เพิ่มเติมที่ step อนุญาต;
- `WebSearch` และ `WebFetch` เฉพาะเมื่อเปิดเครื่องมือเว็บ

## ปฏิเสธเสมอ

คำสั่งที่ทำให้งานหายได้ ไม่ว่าโปรเจกต์จะอนุญาตอะไร: force push (`--force`, `-f`, `--force-with-lease`, refspec ที่ขึ้นต้นด้วย `+`), `git push --delete` และ `--mirror`, `--no-verify` ตอน push หรือ commit, `git commit -n`, `git reset --hard`, `git clean`, `git filter-branch`, `git branch -D`, `git config`, `git remote` และ `git -c`

แต่ละ run แสดงรายการคำสั่งที่ Claude ลองแล้วถูกปฏิเสธ **Open project permissions** ไปที่รายการที่อนุญาต

## `.claude/` ของไดเรกทอรีเอง

run ไม่โหลด `.claude/settings.json` หรือ `settings.local.json` ของไดเรกทอรี (hook หรือ `apiKeyHelper` ที่ commit ไว้จะรันนอกรายการข้างต้น) และไม่โหลด skill, command และ agent ของมันด้วย Claude รับคำสั่งจาก `CLAUDE.md`, `.claude/CLAUDE.md` และ `.claude-worker/prompt.md` การ import แบบ `@file` ไม่ถูกขยาย และไม่อ่าน `CLAUDE.md` ในไดเรกทอรีย่อย การตั้งค่าของคุณใน `~/.claude` ใช้ตามปกติ

## ข้อจำกัด

กฎของ git เทียบกับข้อความของคำสั่ง จึงกันความผิดพลาดได้ แต่กันผู้โจมตีที่ตั้งใจไม่ได้ และคำสั่งที่อนุญาต เช่นตัวรันเทสต์ของคุณ จะรันตามที่รีโพสั่ง run มีสิทธิ์เข้าเครื่องเท่ากับผู้ใช้ของคุณ ใช้เฉพาะรีโพที่ไว้ใจได้ขนาดนั้น หรือรัน kammacron เป็นผู้ใช้แยก ใน container หรือในเครื่องเสมือน

kammacron ไม่ตรวจว่า run push ไปที่ไหน ไม่คุม diff และไม่ revert ให้ ให้ใส่การตรวจเหล่านี้ใน playbook, hook และคำสั่งของโปรเจกต์ `kammacron pause` หยุด worker ทุกที่ทันที
