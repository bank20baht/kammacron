import { runService } from '../effect/run'
import { Effect } from 'effect'
import type { Db } from '../db'
import { getSettings } from '../services/settings'
import { exec } from './git'

const escapeAppleScript = (text: string) => text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

/** A desktop notification (macOS: osascript, Linux: notify-send); nothing elsewhere. */
const desktop = Effect.fn('notify.desktop')(function* (title: string, message: string) {
  if (process.platform === 'darwin')
    yield* exec(
      [
        'osascript',
        '-e',
        `display notification "${escapeAppleScript(message)}" with title "${escapeAppleScript(title)}"`,
      ],
      { cwd: '/' },
    )
  else if (process.platform === 'linux') yield* exec(['notify-send', title, message], { cwd: '/' })
})

/** Tells the person: on the desktop when Settings allows, and to the webhook when one is set. */
export const notifier = (db: Db) => async (title: string, message: string) => {
  const settings = await runService(getSettings(db))
  const sends: Promise<unknown>[] = channels(process.env, title, message).map(
    ({ url, body, token }) =>
      fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      }),
  )
  if (settings.desktop_notifications) sends.push(runService(desktop(title, message)))
  if (settings.webhook_url)
    sends.push(
      fetch(settings.webhook_url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // `text` reads as a message in Slack and Discord-compatible hooks; the rest for anything else
        body: JSON.stringify({
          text: `*${title}*\n${message}`,
          title,
          message,
          source: 'kammacron',
        }),
        signal: AbortSignal.timeout(10_000),
      }),
    )
  await Promise.allSettled(sends)
}

type Destination = { url: string; body: unknown; token?: string }
/** Provider credentials stay in the server environment. Never include raw job output. */
export const channels = (
  env: Record<string, string | undefined>,
  title: string,
  message: string,
) => {
  const destinations: Destination[] = []
  const text = (title + '\n' + message).slice(0, 1900)
  const slack = env['KAMMACRON_SLACK_WEBHOOK']
  const discord = env['KAMMACRON_DISCORD_WEBHOOK']
  const telegram = env['KAMMACRON_TELEGRAM_TOKEN']
  const chat = env['KAMMACRON_TELEGRAM_CHAT']
  const line = env['KAMMACRON_LINE_TOKEN']
  const to = env['KAMMACRON_LINE_TO']
  if (slack) destinations.push({ url: slack, body: { text, mrkdwn: false } })
  if (discord)
    destinations.push({ url: discord, body: { content: text, allowed_mentions: { parse: [] } } })
  if (telegram && chat)
    destinations.push({
      url: 'https://api.telegram.org/bot' + telegram + '/sendMessage',
      body: { chat_id: chat, text },
    })
  if (line && to)
    destinations.push({
      url: 'https://api.line.me/v2/bot/message/push',
      token: line,
      body: { to, messages: [{ type: 'text', text }] },
    })
  return destinations
}
