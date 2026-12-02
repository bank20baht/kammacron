// @ts-check
import starlight from '@astrojs/starlight'
import { defineConfig } from 'astro/config'

export default defineConfig({
  site: 'https://kammacron.pages.dev',
  output: 'static',
  server: { port: 4321 },
  integrations: [
    starlight({
      title: 'kammacron',
      // English at /, Thai at /th/ (a page not translated yet shows in English)
      defaultLocale: 'root',
      locales: {
        root: { label: 'English', lang: 'en' },
        th: { label: 'ไทย', lang: 'th' },
      },
      description:
        'A Kanban board and a cron-job GUI on your own machine. Schedule Claude or Codex with your own prompt, or any command, and only look when something needs you.',
      logo: { src: './src/assets/app-mark.webp', replacesTitle: false },
      favicon: '/favicon.ico?v=buffalo-1',
      // a guide's title with its sticker beside it (frontmatter `sticker:`)
      components: { PageTitle: './src/components/PageTitle.astro' },
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/bank20baht/kammacron' },
      ],
      customCss: [
        '@fontsource/anuphan/400.css',
        '@fontsource/anuphan/600.css',
        '@fontsource/anuphan/700.css',
        '@fontsource/jetbrains-mono/400.css',
        './src/styles/theme.css',
      ],
      sidebar: [
        {
          label: 'Start here',
          translations: { th: 'เริ่มต้น' },
          items: [
            { slug: 'start/install', label: 'Install', translations: { th: 'ติดตั้ง' } },
            { slug: 'start/first-steps', label: 'First steps', translations: { th: 'เริ่มใช้งาน' } },
            {
              slug: 'start/walkthrough',
              label: 'A real project, start to finish',
              translations: { th: 'โปรเจกต์จริง ตั้งแต่ต้นจนจบ' },
            },
          ],
        },
        {
          label: 'Guides',
          translations: { th: 'คู่มือ' },
          items: [
            { slug: 'guides/board', label: 'The board', translations: { th: 'บอร์ด' } },
            {
              slug: 'guides/schedules',
              label: 'Cron jobs and the calendar',
              translations: { th: 'Cron job และปฏิทิน' },
            },
            {
              slug: 'guides/worker',
              label: 'How a card is worked',
              translations: { th: 'การ์ดถูกทำงานอย่างไร' },
            },
            { slug: 'guides/playbook', label: 'Playbooks', translations: { th: 'Playbook' } },
            { slug: 'guides/review', label: 'Review', translations: { th: 'Review' } },
            {
              slug: 'guides/sessions',
              label: 'Sessions on this machine',
              translations: { th: 'Session บนเครื่องนี้' },
            },
            {
              slug: 'guides/permissions',
              label: 'Permissions and safety',
              translations: { th: 'สิทธิ์และความปลอดภัย' },
            },
            { slug: 'guides/mcp', label: 'Agents and MCP', translations: { th: 'Agent และ MCP' } },
            {
              slug: 'guides/notifications',
              label: 'Alerts and notifications',
              translations: { th: 'การแจ้งเตือน' },
            },
            {
              slug: 'guides/remote',
              label: 'Reaching it from elsewhere',
              translations: { th: 'เข้าถึงจากที่อื่น' },
            },
          ],
        },
        {
          label: 'Reference',
          translations: { th: 'อ้างอิง' },
          items: [
            { slug: 'reference/cli', label: 'CLI', translations: { th: 'CLI' } },
            {
              slug: 'reference/project-settings',
              label: 'Project settings',
              translations: { th: 'ตั้งค่าโปรเจกต์' },
            },
            {
              slug: 'reference/settings',
              label: 'Global settings',
              translations: { th: 'ตั้งค่าส่วนกลาง' },
            },
            {
              slug: 'reference/environment',
              label: 'Environment variables',
              translations: { th: 'ตัวแปรสภาพแวดล้อม' },
            },
            { slug: 'reference/api', label: 'HTTP API', translations: { th: 'HTTP API' } },
            { slug: 'reference/data', label: 'Data on disk', translations: { th: 'ข้อมูลบนดิสก์' } },
          ],
        },
        { slug: 'development', label: 'Development', translations: { th: 'การพัฒนา' } },
      ],
    }),
  ],
})
