import { bootstrapApplication } from '@angular/platform-browser'
import { App } from './app/app'
import { appConfig } from './app/app.config'

// No theme chosen yet: the system's, said on <html>. Left unsaid, the library turns dark by itself
// on a dark system while this app's light colours (styles.css) still hold: dark text on dark.
const root = document.documentElement
root.dataset['bahtTheme'] ??= matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

// Registers the shell's <baht-*> elements in a chunk of their own; they upgrade in place once it
// lands. A page's elements come with the page (see elements.ts).
void import('./elements')

// The service worker makes it installable (a Dock or taskbar app) and says how to start the
// server when it is down; it caches nothing. Browsers give it only on localhost or https.
if ('serviceWorker' in navigator)
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })

bootstrapApplication(App, appConfig).catch((err: unknown) => {
  console.error(err)
})
