/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The desktop shell's front end.
 *
 * One document, two entry points: `index.html` is the main window's chrome, and
 * `index.html#/settings` is the settings window. The hash is the whole router —
 * two states do not need more, and a router library would be a dependency whose
 * only job is an `if`.
 *
 * What this is NOT, and must never become: a configuration editor. No field, no
 * form, no picker and no canvas here writes configuration — the shell reveals a
 * folder and copies an MCP snippet, and the user's own AI edits the file. That
 * is the whole reason the local editing loop can be free, so the refusal is a
 * condition of the design rather than a preference about scope.
 *
 * The chrome here is vanilla TypeScript: a handful of states with no shared
 * data model. Views that reuse the engine's components are React, compiled
 * from the engine's source ([internal ref] A2): the engine's idiom, not a second one.
 *
 * Nothing is loaded from the engine at run time. The shell supervises the
 * binary as a separate process and the two ship on different cadences, so what
 * crosses is source at build time, and only the browser-safe modules
 * `vite-plugin-engine-source.ts` allows. The release mirror's closure walker
 * enforces the other direction (`src/` reaching into `desktop/` aborts the
 * release).
 */

import {
  bundlePending,
  onBundle,
  onStateChange,
  shellSnapshot,
  type BundleImported,
  type BundleView,
  type ProjectRef,
  type Settings,
  type StatePayload,
} from './bridge'
import { mustFind } from './dom'
import { startFrameHub } from './editor/frame-hub'
import { appsList } from './editor/ipc'
import type { ListedApp } from './editor/model'
import type { EditorHandle } from './editor/mount'
import { loadRecents, renderMainView } from './views/main-view'
import { loadSettings, renderSettingsView, type Tab } from './views/settings-view'

const isSettingsWindow = (): boolean => window.location.hash.startsWith('#/settings')

/**
 * The state the front end holds, which is deliberately almost none.
 *
 * Everything that matters — whether the engine is up, on what port, with what
 * project — lives in Rust and arrives as a payload. What is kept here is only
 * what Rust has no opinion about: which tab is showing, which template tile was
 * clicked, and the last thing that went wrong.
 */
interface UiState {
  payload: StatePayload
  recents: readonly ProjectRef[]
  settings: Settings | null
  tab: Tab
  pendingTemplate: string | null
  pendingUrl: string | null
  draftName: string
  notice: string | null
  /** The bundle dialog Rust holds for a `bundle=` link, if one is waiting. */
  bundle: BundleView | null
  /**
   * A finished bundle import, while its password is on screen. Held in this
   * page's memory only, and dropped once the app is opened: it is never
   * written anywhere.
   */
  imported: BundleImported | null
}

const FALLBACK: StatePayload = {
  state: { kind: 'idle' },
  project: null,
  engine: null,
}

/**
 * How often the shell re-reads the engine's `status.json`.
 *
 * A refused save changes nothing the shell can be told about: the engine keeps
 * serving, the process keeps running, no event fires. The only way the window
 * learns that the file on disk is not the file being served is by looking, so
 * it looks — and two seconds is fast enough that the answer arrives while the
 * user is still watching for it, and slow enough to cost nothing.
 */
const STATUS_POLL_MS = 2000

/**
 * Everything about a payload that should make the screen change.
 *
 * Polling and re-rendering unconditionally would rebuild the DOM every two
 * seconds — throwing away what is typed in the create form, the client tab
 * chosen on the AI screen, and the scroll position of the log. Comparing a
 * cheap signature first means the redraw happens on the reload that matters and
 * on no other tick.
 */
const signature = (payload: StatePayload): string =>
  JSON.stringify([
    payload.state,
    payload.project?.dir ?? null,
    payload.engine?.state ?? null,
    payload.engine?.lastReload?.at ?? null,
    payload.engine?.lastReload?.outcome ?? null,
  ])

/** A payload that says it is `ready`; the editor decodes it before it believes it. */
const saysReady = (payload: unknown): boolean =>
  typeof payload === 'object' &&
  payload !== null &&
  (payload as { readonly type?: unknown }).type === 'ready'

/**
 * Hand the window to the AI chat editor when it has something to show: the
 * builder is ready (its `ready` frame), or this window holds no app yet
 * (`apps_list` marks none `here`: a first launch, or a window opened by "New
 * app", [internal ref] point 4), which opens Welcome. Otherwise the shell's own
 * chrome stays. The builder's frames are held from this instant, before
 * anything is awaited, so a frame emitted while the editor's chunk loads is
 * not lost.
 */
const routeToEditor = (root: HTMLElement, onShown: () => void): void => {
  const hub = startFrameHub()
  const hideShell = (): void => {
    onShown()
    root.hidden = true
    root.replaceChildren()
  }
  let editor: Promise<EditorHandle> | undefined
  const load = (firstRun: boolean, apps?: readonly ListedApp[]): Promise<EditorHandle> => {
    editor ??= import('./editor/mount').then(({ startEditor }) =>
      startEditor({ hub, firstRun, apps, hideShell })
    )
    return editor
  }
  hub.subscribe((payload) => {
    if (saysReady(payload)) void load(false)
  })
  void appsList().then(
    (apps) => {
      if (!apps.some((app) => app.here))
        void load(true, apps).then((handle) => handle.firstRun(apps))
    },
    // No list means no editor in this window yet: the shell's own chrome stays.
    () => undefined
  )
}

const boot = async (): Promise<void> => {
  const root = mustFind<HTMLElement>('#shell')
  const settingsWindow = isSettingsWindow()
  let editorShown = false
  if (!settingsWindow)
    routeToEditor(root, () => {
      editorShown = true
    })

  const ui: UiState = {
    payload: FALLBACK,
    recents: [],
    settings: null,
    tab: 'project',
    pendingTemplate: null,
    pendingUrl: null,
    draftName: '',
    notice: null,
    bundle: null,
    imported: null,
  }

  const draw = (): void => {
    // The editor holds the window: the shell's chrome is not drawn under it.
    if (editorShown) return
    if (settingsWindow) {
      renderSettingsView(
        {
          root,
          refresh: () => {
            void reload()
          },
          tab: ui.tab,
          setTab: (tab) => {
            ui.tab = tab
            draw()
          },
          settings: ui.settings,
          notice: ui.notice,
          setNotice: (message) => {
            ui.notice = message
          },
        },
        ui.payload
      )
      return
    }
    renderMainView(
      {
        root,
        refresh: draw,
        recents: ui.recents,
        pendingTemplate: ui.pendingTemplate,
        setPendingTemplate: (slug) => {
          ui.pendingTemplate = slug
        },
        pendingUrl: ui.pendingUrl,
        setPendingUrl: (url) => {
          ui.pendingUrl = url
        },
        draftName: ui.draftName,
        setDraftName: (name) => {
          ui.draftName = name
        },
        notice: ui.notice,
        setNotice: (message) => {
          ui.notice = message
          draw()
        },
        bundle: ui.bundle,
        imported: ui.imported,
        setImported: (imported) => {
          ui.imported = imported
          draw()
        },
      },
      ui.payload
    )
  }

  const reload = async (): Promise<void> => {
    const [payload, recents, settings] = await Promise.all([
      shellSnapshot().catch(() => FALLBACK),
      settingsWindow ? Promise.resolve([] as readonly ProjectRef[]) : loadRecents(),
      settingsWindow ? loadSettings() : Promise.resolve(null),
    ])
    ui.payload = payload
    ui.recents = recents
    ui.settings = settings
    draw()
  }

  // Draw before awaiting anything. The alternative is a blank window for as
  // long as the first IPC round trip takes, which on a cold start is exactly
  // when the user is wondering whether they double-clicked.
  draw()
  await reload()

  await onStateChange((payload) => {
    ui.payload = payload
    // A state change can mean a project was just created, so the recents the
    // gallery shows are stale. Cheap to re-read, and wrong if we do not.
    if (!settingsWindow) {
      void loadRecents().then((recents) => {
        ui.recents = recents
        draw()
      })
      return
    }
    draw()
  })

  // The engine's verdict on a save arrives in a file, not an event — see
  // STATUS_POLL_MS. Both windows watch it: the main window because it is what
  // the user is looking at when "open in browser" is on, and the settings
  // window because it is where they come to find out what went wrong.
  window.setInterval(() => {
    void shellSnapshot()
      .then((payload) => {
        if (signature(payload) === signature(ui.payload)) return
        ui.payload = payload
        draw()
      })
      .catch(() => {
        // A failed snapshot means the IPC call did not land, which says nothing
        // about the engine. Keep showing the last thing that was true.
      })
  }, STATUS_POLL_MS)

  if (!settingsWindow) {
    // A `bundle=` link: no native dialog, the one consent dialog is drawn here
    // once the engine has inspected the bundle. Rust holds its state, so it is
    // read on boot too — showing it may have reloaded this page.
    const showBundle = (view: BundleView | null): void => {
      if (view !== null && ui.bundle === null) ui.notice = null
      // Pre-fill the folder name once, when the dialog first becomes
      // importable — not on every redraw, which would overwrite what was typed.
      if (view?.kind === 'ready' && ui.bundle?.kind !== 'ready')
        ui.draftName = view.folderSuggestion
      ui.bundle = view
      draw()
    }
    await onBundle(showBundle)
    showBundle(await bundlePending().catch(() => null))
  }
}

void boot().catch((error: unknown) => {
  const root = document.querySelector<HTMLElement>('#shell')
  if (root === null) return
  const message = error instanceof Error ? error.message : String(error)
  root.textContent = `Sovrium's window could not start: ${message}`
})
