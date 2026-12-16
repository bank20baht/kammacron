import type { APIRoute } from 'astro'
import { getCollection } from 'astro:content'

function section(path: string) {
  const th = path.startsWith('/th/')
  const slug = path.slice(th ? '/th/'.length : '/'.length)
  if (!slug || slug.startsWith('start/')) return th ? 'เริ่มต้น' : 'Getting started'
  if (slug.startsWith('guides/')) return th ? 'คู่มือ' : 'Guides'
  return th ? 'อ้างอิง' : 'Reference'
}

export const GET: APIRoute = async ({ site }) => {
  const docs = await getCollection('docs', ({ data }) => !data.draft)
  const groups: Record<ReturnType<typeof section>, string[]> = {
    'Getting started': [],
    Guides: [],
    Reference: [],
    เริ่มต้น: [],
    คู่มือ: [],
    อ้างอิง: [],
  }

  for (const { id, data } of docs) {
    const path = !id || id === 'index' ? '/' : `/${id}/`
    const links = groups[section(path)]
    const description = data.description ? `: ${data.description}` : ''
    const link = `- [${data.title}](${new URL(path, site)})${description}`
    if (path.endsWith('/start/install/')) links.unshift(link)
    else links.push(link)
  }

  const sections = [
    '# kammacron',
    '> kammacron runs commands, checks URLs and schedules Claude or Codex to work on Kanban cards on your machine.',
    'The app runs locally on macOS or Linux with Bun 1.3+. Scheduled agents already have board access. For interactive clients, see the MCP guide. Thai guides follow the English documentation.',
  ]
  for (const [title, links] of Object.entries(groups)) {
    if (links.length) sections.push(`## ${title}`, links.join('\n'))
  }

  return new Response(sections.join('\n\n') + '\n', {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
