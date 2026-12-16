// @ts-check
import starlight from '@astrojs/starlight'
import { defineConfig } from 'astro/config'

/**
 * @param {string} slug
 * @param {string} label
 * @param {string} th
 * @param {string} icon
 */
const page = (slug, label, th, icon) => ({
  slug,
  label,
  translations: { th },
  attrs: { 'data-doc-icon': icon },
})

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
      head: [{ tag: 'link', attrs: { rel: 'describedby', href: '/llms.txt', type: 'text/plain' } }],
      components: {
        Header: './src/components/Header.astro',
        Hero: './src/components/Hero.astro',
        PageTitle: './src/components/PageTitle.astro',
        ThemeProvider: './src/components/ThemeProvider.astro',
      },
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/bank20baht/kammacron' },
      ],
      customCss: [
        '@20baht/ui/css/tokens.css',
        '@20baht/ui/css/components/base.css',
        '@20baht/ui/css/components/button.css',
        '@20baht/ui/css/components/icon.css',
        '@fontsource-variable/noto-sans-thai/index.css',
        '@fontsource/jetbrains-mono/400.css',
        './src/styles/theme.css',
      ],
      sidebar: [
        {
          label: 'Start here',
          translations: { th: 'เริ่มต้น' },
          items: [
            page('start/install', 'Install', 'ติดตั้ง', 'download'),
            page('start/first-steps', 'Run your first job', 'ลองรันงานแรก', 'play'),
            page('start/walkthrough', 'Find and fix bugs', 'ตัวอย่างการหาและแก้บั๊ก', 'search'),
          ],
        },
        {
          label: 'Guides',
          translations: { th: 'คู่มือ' },
          items: [
            page('guides/board', 'The board', 'บอร์ด', 'columns'),
            page('guides/schedules', 'Cron jobs and the calendar', 'Cron job และปฏิทิน', 'calendar'),
            page('guides/worker', 'Project worker', 'ให้ worker รับงาน', 'bot'),
            page('guides/playbook', 'Playbooks', 'Playbook', 'book'),
            page('guides/review', 'Review', 'ตรวจงาน', 'file-check'),
            page('guides/sessions', 'Sessions', 'เซสชัน', 'activity'),
            page('guides/permissions', 'Permissions and safety', 'สิทธิ์และความปลอดภัย', 'shield'),
            page('guides/mcp', 'Agents and MCP', 'Agent และ MCP', 'key'),
            page('guides/notifications', 'Alerts and notifications', 'การแจ้งเตือน', 'send'),
            page('guides/remote', 'Remote access', 'เข้าใช้จากเครื่องอื่น', 'globe'),
          ],
        },
        {
          label: 'Reference',
          collapsed: true,
          translations: { th: 'อ้างอิง' },
          items: [
            page('reference/cli', 'CLI', 'CLI', 'terminal'),
            page('reference/project-settings', 'Project settings', 'ตั้งค่าโปรเจกต์', 'folder'),
            page('reference/settings', 'Global settings', 'ตั้งค่าส่วนกลาง', 'settings'),
            page('reference/environment', 'Environment variables', 'ตัวแปรสภาพแวดล้อม', 'layers'),
            page('reference/api', 'HTTP API', 'HTTP API', 'network'),
            page('reference/data', 'Data on disk', 'ข้อมูลบนดิสก์', 'disk'),
          ],
        },
        page('development', 'Development', 'การพัฒนา', 'code'),
      ],
    }),
  ],
})
