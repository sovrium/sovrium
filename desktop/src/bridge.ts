/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every call this front end makes into Rust, typed once.
 *
 * The types here are the other half of `src-tauri/src/commands.rs` and
 * `sidecar.rs`. They are hand-written rather than generated, so a rename on one
 * side is a silent blank screen on the other — which is why the Rust side pins
 * the wire shape of `ShellState` in a unit test (`shell_states_round_trip_as_
 * tagged_json`) rather than trusting serde's rename rules to stay put.
 *
 * Nothing in this module is reachable from the page the engine serves. The
 * `main` window holds these permissions while it is showing the shell's own
 * chrome, and holds none of them the moment it is navigated to
 * `http://127.0.0.1:<port>` — a capability without a `remote` block applies to
 * local content only. That is why the settings window exists separately.
 */

import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { listenHere } from './own-events'

import { common } from './copy'

/** Mirrors `sidecar::ShellState`. The tag is `kind`. */
export type ShellState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'starting' }
  /**
   * `origin` is the address the engine reports it bound, `http://127.0.0.1:<port>`:
   * the one address the shell starts the engine on and probes. The shell uses
   * it as given rather than composing one from the port.
   */
  | { readonly kind: 'serving'; readonly port: number; readonly origin: string }
  | { readonly kind: 'restarting'; readonly attempt: number }
  | { readonly kind: 'paused' }
  | { readonly kind: 'failed'; readonly message: string; readonly tail: readonly string[] }

export interface ProjectRef {
  readonly dir: string
  readonly configFile: string
  readonly name: string
  readonly template: string | null
  /**
   * Whether this project's config is a format an AI may write (`.yaml`, `.yml`
   * or `.json`, [internal ref] D6). Derived by Rust from `configFile` on every read,
   * never stored, so it cannot disagree with the file. `false` for `app.ts`.
   */
  readonly aiWritesSupported: boolean
  /**
   * "Let my AI edit", as the user set it for this project. Off by default.
   * Read `McpSnippet.writesEnabled` for whether it is in effect: this stored
   * value can say "on" for a config an AI may not write.
   */
  readonly aiWrites: boolean
}

/**
 * One thing the engine could not read, in `sovrium validate --json`'s vocabulary.
 *
 * Mirrors `ConfigFinding` in `src/domain/models/app/app-excess-property-report.ts`.
 * `accepted` is the only field that says what to DO rather than what went wrong,
 * and the engine documents it as never elided — so the UI renders it whole. A
 * truncated list of accepted values reads as the complete set, and an assistant
 * handed a truncated one writes the wrong fix confidently.
 */
export interface ConfigFinding {
  /** Dotted path from the config root; `''` for the config as a whole. */
  readonly path: string
  readonly message: string
  readonly accepted?: readonly string[]
  /** The `$ref` partial the mistake lives in, when the config is split. */
  readonly sourceFile?: string
  readonly severity?: string
}

/**
 * What the engine's last save did, from `status.json`.
 *
 * `outcome` is the field the UI branches on, and its three failure values are
 * three different situations for the user, not three shades of one: `kept`
 * means nothing stopped, `rolled-back` means something stopped and recovered,
 * and `down` means nothing is answering. Mirrors `StatusReloadRecord` in
 * `src/infrastructure/server/status-file.ts`.
 */
export interface StatusReloadRecord {
  readonly at?: string
  readonly kind?: 'hot' | 'restart'
  readonly durationMs?: number
  readonly outcome?: 'success' | 'kept' | 'rolled-back' | 'down'
  readonly phase?: 'load' | 'preflight' | 'boot'
  readonly findings?: readonly ConfigFinding[]
}

/**
 * The engine's `status.json` ([internal ref] D5), as far as the shell reads it.
 *
 * Every field is optional, because this file is written by a binary that ships
 * on its own cadence: a newer engine has to be readable by an older shell, and
 * an engine old enough to write no such file at all must not break a newer one.
 * `null` therefore means "no information", never "nothing is wrong" — the shell
 * never takes the absence of this file as evidence of health.
 */
export interface EngineStatus {
  /** `serving` · `rejected` · `down`. */
  readonly state: string | null
  readonly port: number | null
  readonly configHash: string | null
  readonly lastReload: StatusReloadRecord | null
}

export interface StatePayload {
  readonly state: ShellState
  readonly project: ProjectRef | null
  readonly engine: EngineStatus | null
}

export interface Settings {
  readonly activeProject: ProjectRef | null
  readonly recents: readonly ProjectRef[]
  readonly port: number | null
  readonly openInBrowser: boolean
  readonly checkUpdates: boolean
  /** The editor's language the person chose, or null to follow the computer's. */
  readonly locale?: string | null
  /** The local model whose download runs, carried on at launch when Sovrium quit during it. */
  readonly downloadingModel?: string | null
}

export interface SettingsPatch {
  readonly port?: number | null
  readonly openInBrowser?: boolean
  readonly checkUpdates?: boolean
  /** Keep the editor's language: `"en"`, `"fr"`, or null to follow the computer's. */
  readonly locale?: string | null
}

export interface Versions {
  readonly shell: string
  readonly engine: string | null
  readonly matched: boolean
}

export interface McpSnippet {
  readonly command: string
  readonly args: readonly string[]
  /** The `mcpServers` block, for a client configured by file. */
  readonly json: string
  /** The `claude mcp add …` one-liner, for a client configured by CLI. */
  readonly cli: string
  readonly projectDir: string | null
  /** Whether the bundled engine answers `sovrium mcp`. Probed, not assumed. */
  readonly available: boolean
  /** Environment the client sets on the server process; empty by default. */
  readonly env: Readonly<Record<string, string>>
  /** Whether "Let my AI edit" is on, so `env` carries `MCP_CONFIG_WRITE`. */
  readonly writesEnabled: boolean
  /** Whether the switch can be turned on: a project is open and its config is not `.ts`. */
  readonly writesSupported: boolean
  /** The server's name in both forms, `sovrium-<project>`, so two projects can coexist. */
  readonly entryName: string
  /**
   * Where Claude Desktop's configuration file is, when "Connect Claude Desktop"
   * is offered on this machine; `null` hides the button.
   */
  readonly claudeDesktopPath: string | null
  /** Whether the shell has written this project's Claude Desktop entry before. */
  readonly claudeDesktopConnected: boolean
}

/** Add or replace the open project's Claude Desktop entry, or take one out. */
export type ClientWriteAction = 'connect' | 'remove'

/**
 * What the consent dialog shows before a write to Claude Desktop's
 * configuration ([internal ref] A2), or why the shell will not write it.
 */
export type ClaudeDesktopPreview =
  | {
      readonly kind: 'ready'
      readonly path: string
      readonly entryName: string
      /** The entry exactly as it will be written. */
      readonly entry: string
      readonly writesEnabled: boolean
      readonly fileExists: boolean
      /** `null` when there is no file yet, so nothing to back up. */
      readonly backupPath: string | null
      readonly alreadyPresent: boolean
      /** Confirming would change nothing. */
      readonly unchanged: boolean
      readonly fingerprint: string
    }
  | {
      readonly kind: 'refused'
      /** One sentence; never quotes the file. */
      readonly reason: string
      /** The copy-snippet block to add by hand instead. */
      readonly fallback: string
    }

export type ClaudeDesktopApplied =
  | { readonly kind: 'written'; readonly backupPath: string | null }
  | { readonly kind: 'unchanged' }
  /** The file changed since the dialog was shown: preview again. */
  | { readonly kind: 'changed' }

export interface UndoAvailability {
  readonly available: boolean
  readonly snapshots: number
  /** ISO-8601 instant a restore would return to, or `null` if there is none. */
  readonly target: string | null
}

export interface ValidationReport {
  readonly ok: boolean
  readonly structured: boolean
  readonly output: string
}

/** The publisher verdict `sovrium init --from-bundle --inspect` reports. */
export type BundleVerdict = 'verified' | 'unverified' | 'refused'

/**
 * Where a consent dialog came from: a bundle archive, or one config document
 * at an address. Mirrors `bundle_import::Road`.
 */
export type ImportRoad = 'bundle' | 'document'

/** An automation step that runs TypeScript, as the engine names it. */
export interface CodeStep {
  readonly automation: string
  readonly step: string
}

/**
 * The consent dialog's state, for a `sovrium://new?bundle=` link ([internal ref] A1)
 * and for a configuration's address, which reaches the same dialog after
 * `sovrium init --from-url --inspect`.
 * Mirrors `bundle_import::BundleView`; the tag is `kind`.
 *
 * Held in Rust, not here: the shell may navigate this window back to its own
 * chrome to show the dialog, which reloads the page, so the window reads it
 * with `bundlePending()` on every boot as well as from the event.
 */
export type BundleView =
  | {
      readonly kind: 'fetching'
      /** Which road the address came by; optional, so a view without it still renders. */
      readonly road?: ImportRoad
      readonly host: string
    }
  | {
      readonly kind: 'ready'
      /** A bundle carries a publisher verdict; a document never does. */
      readonly road: ImportRoad
      /** Where the archive was downloaded from, after redirects. */
      readonly host: string
      /** The host the link named, when it differs from `host`. */
      readonly linkHost: string | null
      readonly name: string
      /** Compressed size in bytes. */
      readonly size: number
      readonly verdict: Exclude<BundleVerdict, 'refused'>
      readonly containsDemoData: boolean
      /** Every automation step that runs code; empty when the project has none. */
      readonly containsCode: readonly CodeStep[]
      readonly folderSuggestion: string
      /** The inspected archive's or document's sha256, sent back with the `link` door. */
      readonly sha256: string
    }
  | {
      readonly kind: 'refused'
      /** Which road the address came by; optional, so a view without it still renders. */
      readonly road?: ImportRoad
      readonly host: string
      readonly reason: string
    }

/** The admin a bundle import created. Shown once; never stored anywhere. */
export interface BundleCredentials {
  readonly email: string
  readonly password: string
}

export interface BundleImported {
  /** Recorded in the recents, not started yet: `openProject` starts it. */
  readonly project: ProjectRef
  /** `null` for an app without sign-in. */
  readonly credentials: BundleCredentials | null
  /** Set when the project was written but its demo data was not loaded. */
  readonly warning: string | null
}

export const STATE_EVENT = 'sovrium://state'
export const BUNDLE_EVENT = 'sovrium://bundle'
/** The open app's folder list changed (a grant, a revoke, or its engine named its folders). */
export const COMPUTER_FOLDERS_EVENT = 'sovrium://computer-folders'
/**
 * The open app's quick actions may have changed: a choice was stored, or the
 * app started, stopped or was switched. No payload; read the view again. An
 * edit of the app's configuration while it runs sends nothing.
 */
export const QUICK_ACTIONS_EVENT = 'sovrium://quick-actions'

export const shellSnapshot = (): Promise<StatePayload> => invoke('shell_snapshot')
export const shellLogs = (): Promise<string[]> => invoke('shell_logs')
export const shellVersions = (): Promise<Versions> => invoke('shell_versions')

export const settingsRead = (): Promise<Settings> => invoke('settings_read')
export const settingsWrite = (patch: SettingsPatch): Promise<Settings> =>
  invoke('settings_write', { patch })

export const createProject = (
  parentDir: string,
  folderName: string,
  template: string
): Promise<ProjectRef> => invoke('create_project', { parentDir, folderName, template })

/**
 * Ask the engine to inspect a configuration's address. Writes nothing: the
 * result arrives as the consent dialog (`onBundle`), and the project is only
 * created from there, pinned to the bytes the dialog showed.
 */
export const inspectFromUrl = (url: string): Promise<void> => invoke('inspect_from_url', { url })

/** The bundle dialog to show now, if a `bundle=` link is waiting. */
export const bundlePending = (): Promise<BundleView | null> => invoke('bundle_pending')
/**
 * Import what the dialog shows. The archive or address, and its sha256, are
 * the ones Rust holds from the inspection; the frontend says where, and sends
 * back the sha256 the dialog showed, so another inspection held since is not
 * imported.
 */
export const bundleImport = (
  parentDir: string,
  folderName: string,
  sha256: string
): Promise<BundleImported> => invoke('bundle_import', { parentDir, folderName, sha256 })
/** Decline the bundle: Rust deletes the download and closes the dialog. */
export const bundleDiscard = (): Promise<void> => invoke('bundle_discard')

export const openProject = (dir: string): Promise<ProjectRef> => invoke('open_project', { dir })
export const forgetProject = (dir: string): Promise<Settings> => invoke('forget_project', { dir })

export const restartEngine = (): Promise<void> => invoke('restart_engine')
export const pauseEngine = (): Promise<void> => invoke('pause_engine')
export const revealProject = (): Promise<void> => invoke('reveal_project')
export const revealSettingsFolder = (): Promise<void> => invoke('reveal_settings_folder')
export const openAppInBrowser = (): Promise<void> => invoke('open_app_in_browser')
export const openSettingsWindow = (): Promise<void> => invoke('open_settings_window')

export const mcpSnippet = (): Promise<McpSnippet> => invoke('mcp_snippet')
/** Turn "Let my AI edit" on or off for the open project. Refused for `app.ts`. */
export const setAiWrites = (enabled: boolean): Promise<Settings> =>
  invoke('set_ai_writes', { enabled })
/** Compute a write to Claude Desktop's configuration. Writes nothing. */
export const claudeDesktopPreview = (
  action: ClientWriteAction,
  dir: string | null = null
): Promise<ClaudeDesktopPreview> => invoke('claude_desktop_preview', { action, dir })
/** Apply the write the user confirmed, identified by its preview's fingerprint. */
export const claudeDesktopApply = (fingerprint: string): Promise<ClaudeDesktopApplied> =>
  invoke('claude_desktop_apply', { fingerprint })
/**
 * The open app's computer switch ([internal ref] D1): whether it may act on this
 * computer. Kept by the shell beside the app, never in the config. Refused
 * with a sentence when no project is open.
 */
export const computerAccessRead = (): Promise<boolean> => invoke('computer_access_read')
/** Flip the switch; a running engine restarts, so the app's window reloads. */
export const setComputerAccess = (enabled: boolean): Promise<boolean> =>
  invoke('set_computer_access', { enabled })
/** One folder name of the open app, as `computer_folders_read` lists it. */
export interface ComputerFolder {
  /** The app's word for the folder ([internal ref] D5): display text, never a path. */
  readonly name: string
  /** Whether the app's config uses it, as its engine last said. */
  readonly used: boolean
  /** The folder the person chose for it, when there is one. */
  readonly path: string | null
  /** Whether that folder is there now (a drive may be disconnected). */
  readonly available: boolean
}
export interface ComputerFolders {
  /** False until the app's engine has run once since the desktop app started. */
  readonly known: boolean
  readonly folders: readonly ComputerFolder[]
}
/** Why a picked folder was refused; the panel words each one. */
export type FolderRefusal =
  | 'root'
  | 'home'
  | 'system'
  | 'hidden'
  | 'project'
  /** Sovrium's own settings, or the Sovrium application itself. */
  | 'settings'
  /** Another Sovrium app's project folder, or a folder holding or inside one. */
  | 'other-app'
  /** One more folder would make the set too long to hand to the app: remove one first. */
  | 'too-many'
  | 'unavailable'
export type FolderGrantOutcome =
  | { readonly outcome: 'granted'; readonly path: string }
  | { readonly outcome: 'cancelled' }
  | { readonly outcome: 'refused'; readonly reason: FolderRefusal; readonly path: string }
/** The open app's folder names and the folders they are bound to ([internal ref] D5). */
export const computerFoldersRead = (): Promise<ComputerFolders> => invoke('computer_folders_read')
/**
 * Bind `name` through the system's folder picker over this window. `title` is
 * the picker's title. A running engine gets the new set at once.
 */
export const computerFolderGrant = (name: string, title: string): Promise<FolderGrantOutcome> =>
  invoke('computer_folder_grant', { name, title })
/** Unbind `name`; resolves with whether there was a grant. */
export const computerFolderRevoke = (name: string): Promise<boolean> =>
  invoke('computer_folder_revoke', { name })
/** Calls `handler` whenever the open app's folder list changes. */
export const onComputerFolders = (handler: () => void): Promise<() => void> =>
  listen<null>(COMPUTER_FOLDERS_EVENT, () => handler())
/** One manual automation the signed-in person may start, as the app lists it. */
export interface StartableAction {
  readonly name: string
  /** The manual trigger's label, else the automation's name. */
  readonly label: string
  /** It asks for information first: the tray opens the app instead of starting it. */
  readonly needsInput: boolean
}
export interface QuickTrayItem {
  readonly name: string
  readonly label: string
}
export interface QuickShortcut {
  /** As the shortcut parser reads it, e.g. `CommandOrControl+Shift+I`. */
  readonly accelerator: string
  readonly automation: string
  /**
   * The automation's label when it was bound, filled by the shell, so the
   * panel can name it while the app is stopped. Absent on a shortcut stored
   * before the shell kept it. Display text only.
   */
  readonly label?: string
}
/** What the panel sends to bind a shortcut: the shell fills the label. */
export type QuickShortcutChoice = Pick<QuickShortcut, 'accelerator' | 'automation'>
/**
 * The open app's quick actions ([internal ref] W5): a desktop setting, never config.
 * `listed` is false when the app is not running, so `available` is empty and
 * only the stored choices show. Signed out, `available` is empty too, and
 * `signedIn` says so.
 */
export interface QuickActions {
  readonly listed: boolean
  readonly available: readonly StartableAction[]
  readonly tray: readonly QuickTrayItem[]
  readonly shortcut: QuickShortcut | null
  readonly trayMax: number
  /**
   * Whether someone is signed in to the app in Sovrium's window: `null` when
   * the app is not serving or did not answer. Tells "signed out" apart from
   * "this stored action was removed" when a choice is missing from `available`.
   */
  readonly signedIn: boolean | null
}
export type ShortcutOutcome =
  | { readonly outcome: 'set' }
  | { readonly outcome: 'invalid' }
  | { readonly outcome: 'taken' }
  | { readonly outcome: 'notStartable' }
export const quickActionsRead = (): Promise<QuickActions> => invoke('quick_actions_read')
/** Put exactly `names` in the tray, in order; `[]` clears it. Rejects with a sentence. */
export const setQuickActionsTray = (names: readonly string[]): Promise<QuickActions> =>
  invoke('set_quick_actions_tray', { names })
/** Bind one combination to one automation, or clear the shortcut with `null`. */
export const setQuickActionsShortcut = (
  choice: QuickShortcutChoice | null
): Promise<ShortcutOutcome> => invoke('set_quick_actions_shortcut', { choice })
/** Calls `handler` whenever the open app's quick actions may have changed. */
export const onQuickActions = (handler: () => void): Promise<() => void> =>
  listen<null>(QUICK_ACTIONS_EVENT, () => handler())
export const undoAvailability = (): Promise<UndoAvailability> => invoke('undo_availability')
/** Put the previous accepted configuration back. Resolves to its ISO instant. */
export const undoRestore = (): Promise<string> => invoke('undo_restore')
export const resetToTemplate = (): Promise<void> => invoke('reset_to_template')
export const validateConfig = (): Promise<ValidationReport> => invoke('validate_config')

/**
 * Subscribe to state changes: `main`'s, sent to every window, and this
 * window's own. Returns the unsubscribe function.
 */
export const onStateChange = (handler: (payload: StatePayload) => void): Promise<UnlistenFn> =>
  listenHere<StatePayload>(STATE_EVENT, (event) => handler(event.payload))

/** Subscribe to the bundle dialog's state. `null` closes it. */
export const onBundle = (handler: (view: BundleView | null) => void): Promise<UnlistenFn> =>
  listen<BundleView | null>(BUNDLE_EVENT, (event) => handler(event.payload))

/**
 * Turn whatever Rust threw into one sentence.
 *
 * A command's `Err(String)` arrives as a bare string; a panic or a permission
 * refusal arrives as something else. Both have to read as an explanation to a
 * person who is not debugging Tauri.
 */
export const errorText = (error: unknown): string => {
  if (typeof error === 'string') return error
  if (error instanceof Error) return error.message
  return common.unknownError
}
