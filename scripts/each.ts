/**
 * `bun run scripts/each.ts <script>` — run `<script>` in every apps/* and
 * packages/* workspace that defines it, one after another, failing on the
 * first non-zero exit, and on a name no workspace defines (a typo would
 * otherwise pass for a check that ran).
 */
import { workspacesWithScript } from './workspaces.ts'

const script = process.argv[2]
if (!script) {
  console.error('usage: bun run scripts/each.ts <script>')
  process.exit(1)
}

const targets = workspacesWithScript(script)
if (targets.length === 0) {
  console.error(`No workspace defines "${script}".`)
  process.exit(1)
}

for (const { name, cwd } of targets) {
  console.log(`\x1b[36m[${name}]\x1b[0m bun run ${script}`)
  const proc = Bun.spawnSync(['bun', 'run', script], {
    cwd,
    env: process.env,
    stdio: ['inherit', 'inherit', 'inherit'],
  })
  if (proc.exitCode !== 0) process.exit(proc.exitCode)
}
