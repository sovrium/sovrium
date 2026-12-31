/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Vite config for the desktop shell's own UI.
 *
 * This bundles the SHELL's chrome — the splash, the project picker, the error
 * panel, the settings page. It does NOT bundle anything the Sovrium binary
 * serves: the app itself is rendered by the sidecar and shown in this window at
 * its loopback origin. Two bundlers, two jobs, and nothing loaded across them
 * at run time.
 *
 * What does cross, at BUILD time, is source: `engineSource()` resolves `@/`
 * into the repository's `src/` for an allow-listed set of browser-safe engine
 * modules (the design recipes, the chat island's parts, the wire contracts, the
 * kernel) and fences everything else out (ADR-092 A2). The Tailwind entry for
 * those components is `src/engine-ui.css`, compiled by `@tailwindcss/postcss`.
 *
 * `--mode harness` builds the UI test harness into `dist-harness/` instead:
 * `harness.html` (engine components mounted on fixture data) and `index.html`
 * with Tauri's IPC mocked, both driven by `specs/fixtures/desktop-shell.ts`.
 * That output never reaches an installer, which reads `dist/` only.
 *
 * `clearScreen: false` because the Tauri CLI multiplexes this process's output
 * with cargo's, and a Vite screen-clear eats the Rust compiler's errors.
 */

import tailwindcss from '@tailwindcss/postcss'
import { defineConfig, type Plugin } from 'vite'

// With the `.ts` extension, against this repository's usual extensionless rule:
// Vite's native config loader resolves this import itself rather than through
// the bundler, and warns that an extensionless specifier will stop working when
// `configLoader: 'native'` becomes the default.
import { engineSource } from './vite-plugin-engine-source.ts'
import { sovriumTemplates } from './vite-plugin-templates.ts'

/**
 * In the harness build only: install the IPC mock before the shell's own entry,
 * so `index.html` runs against fixture answers instead of Rust. Module scripts
 * run in document order, so the mock is in place before `main.ts` invokes.
 */
const harnessIpc = (): Plugin => ({
  name: 'sovrium-harness-ipc',
  transformIndexHtml: {
    // Before Vite bundles the document's scripts, or there is no tag left to
    // put the mock in front of.
    order: 'pre',
    handler: (html, context) => {
      if (!context.filename.endsWith('index.html')) return html
      const entry = /<script\s+type="module"\s+src="\/src\/main\.ts"/
      if (!entry.test(html)) throw new Error('index.html no longer loads /src/main.ts as a module.')
      return html.replace(
        entry,
        (tag) => `<script type="module" src="/src/harness/ipc-mock.ts"></script>\n    ${tag}`
      )
    },
  },
})

export default defineConfig(({ mode }) => ({
  plugins: [
    // The engine's `src/templates/catalog.json`, inlined as a virtual module so the
    // first-run gallery and the binary's embedded templates cannot disagree.
    sovriumTemplates(),
    engineSource(),
    ...(mode === 'harness' ? [harnessIpc()] : []),
  ],
  css: {
    // Tailwind runs on the files that ask for it (`@import 'tailwindcss'`):
    // `src/engine-ui.css`. The shell's own `shell.css` passes through unchanged.
    postcss: { plugins: [tailwindcss()] },
  },
  clearScreen: false,
  server: {
    // Fixed and strict: `tauri dev` waits for exactly this URL, so a port that
    // silently moves leaves the shell waiting on a dev server that is running
    // somewhere else.
    port: 1420,
    strictPort: true,
  },
  // `TAURI_ENV_*` is what the CLI exports into the frontend build (platform,
  // arch, family, debug). Without the prefix Vite drops them and a build cannot
  // tell macOS from Windows.
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    // The shell's webview is fixed per platform, so there is no legacy browser
    // to down-level for. Left explicit rather than inherited: Vite's default
    // target follows its own release cadence, and a silent change here changes
    // what ships inside an installer.
    target: 'es2022',
    // The Rust side is the only consumer, and it reads the directory by name.
    // The harness has its own directory so a test run never leaves a harness
    // page where an installer would pick it up.
    outDir: mode === 'harness' ? 'dist-harness' : 'dist',
    emptyOutDir: true,
    sourcemap: true,
    rolldownOptions: {
      ...(mode === 'harness' ? { input: { index: 'index.html', harness: 'harness.html' } } : {}),
      // Base UI marks its modules `'use client'` for React Server Components;
      // a client-only bundle has nothing to preserve, so the directive is
      // dropped, and saying so once per module would bury a real warning.
      onLog(level, log, handler) {
        if (log.code === 'MODULE_LEVEL_DIRECTIVE' && log.message.includes('use client')) return
        handler(level, log)
      },
    },
  },
}))
