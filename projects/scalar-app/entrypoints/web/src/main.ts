import '@/style.css'

import { appState } from '@web/app-state'
import { router } from '@web/router'
import { createApp } from 'vue'

import App, { type AppProps } from '@/App.vue'
import { useCommandPaletteState } from '@/features/command-palette/hooks/use-command-palette-state'

const el = document.getElementById('scalar-client')

if (!el) {
  console.error('Missing base element to mount to. Exiting...')
} else {
  // Pass in our initial props at the top level

  const app = createApp(App, {
    getAppState: () => appState,
    getCommandPaletteState: () => useCommandPaletteState(),
  } satisfies AppProps)

  app.use(router)
  app.mount(el)
}
