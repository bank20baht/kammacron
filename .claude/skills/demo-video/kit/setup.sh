#!/bin/sh
# Makes (or refreshes) a work dir for the demo video: the scripts, a `kammacron` that runs this
# repo's code on its own data dir and port, the vhs tapes, and the buggy shop repo the agents fix.
#
#   .claude/skills/demo-video/kit/setup.sh [work dir]     default: $TMPDIR/kammacron-video
set -e
KIT=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$KIT/../../../.." && pwd)
WORK=${1:-${TMPDIR:-/tmp}/kammacron-video}
PORT=${DEMO_PORT:-7431}
mkdir -p "$WORK/bin" "$WORK/data" "$WORK/out" "$WORK/clips" "$WORK/tapes"
WORK=$(cd "$WORK" && pwd)
rm -rf "$WORK/scripts" && cp -R "$KIT/scripts" "$WORK/scripts"
cp "$KIT/make.sh" "$WORK/make.sh" && chmod +x "$WORK/make.sh"
echo "$REPO" > "$WORK/repo.txt"

cat > "$WORK/bin/kammacron" <<WRAP
#!/bin/sh
# this repo's kammacron, on the demo's own data dir and port (never the one you use)
export KAMMACRON_DATA_DIR=$WORK/data
export KAMMACRON_PORT=$PORT
export KAMMACRON_NO_UPDATE_CHECK=1
exec bun "$REPO/apps/server/src/cli.ts" "\$@"
WRAP
# `bunx kammacron …` in the tapes runs that same code (what is on main, published or not)
cat > "$WORK/bin/bunx" <<WRAP
#!/bin/sh
[ "\$1" = kammacron ] && shift && exec "$WORK/bin/kammacron" "\$@"
exec "$(command -v bunx)" "\$@"
WRAP
chmod +x "$WORK/bin/kammacron" "$WORK/bin/bunx"

for tape in "$KIT"/tapes/*; do
  name=$(basename "$tape" .in)
  sed -e "s|@WORK@|$WORK|g" -e "s|@PORT@|$PORT|g" "$tape" > "$WORK/tapes/$name"
done

# the shop: a tiny static site with five real bugs, its CLAUDE.md and an add-card skill,
# committed once as "first version"
rm -rf "$WORK/shop" && mkdir "$WORK/shop"
cp "$KIT/shop/index.html" "$KIT/shop/menu.html" "$KIT/shop/app.js" "$WORK/shop/"
cp -R "$KIT/shop/.claude" "$WORK/shop/.claude"
cp "$KIT/shop/CLAUDE.md.in" "$WORK/shop/CLAUDE.md"
# its own git identity, so the agents' commits (and anything they print) never carry yours
(cd "$WORK/shop" && git init -q -b main && git config user.name demo &&
  git config user.email demo@example.com && git add . && git commit -qm "first version")
# what answering "yes" to the project's MCP server does in an interactive claude; kept out of git
cat > "$WORK/shop/.claude/settings.local.json" <<JSON
{ "enableAllProjectMcpServers": true, "permissions": { "allow": ["mcp__kammacron"] } }
JSON
echo ".claude/settings.local.json" >> "$WORK/shop/.git/info/exclude"

echo "work dir: $WORK"
echo "next: build the web app (bun run --filter web build), then $WORK/make.sh, then python3 $WORK/scripts/compose.py"
