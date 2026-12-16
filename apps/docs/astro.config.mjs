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
        'Schedule commands, check URLs and manage tasks for Claude or Codex on a local Kanban board.',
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
            {
              slug: 'start/first-steps',
              label: 'Run your first job',
              translations: { th: 'ลองรันงานแรก' },
            },
            {
              slug: 'start/walkthrough',
              label: 'Find and fix bugs',
              translations: { th: 'ตัวอย่างการหาและแก้บั๊ก' },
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
              label: 'Project worker',
              translations: { th: 'ให้ worker รับงาน' },
            },
            { slug: 'guides/playbook', label: 'Playbooks', translations: { th: 'Playbook' } },
            { slug: 'guides/review', label: 'Review', translations: { th: 'ตรวจงาน' } },
            {
              slug: 'guides/sessions',
              label: 'Sessions',
              translations: { th: 'เซสชัน' },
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
              label: 'Remote access',
              translations: { th: 'เข้าใช้จากเครื่องอื่น' },
            },
          ],
        },
        {
          label: 'Reference',
          collapsed: true,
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
