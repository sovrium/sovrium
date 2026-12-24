/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every sentence the shell says, in one file.
 *
 * ## Why this file exists
 *
 * The shell ships **English only in v1**, and this is where the decision is
 * made reversible. The engine is bilingual and `sovrium.com` is EN+FR, so an FR
 * shell is a question of when rather than whether — and the cost of answering it
 * later is entirely a function of how scattered the strings were. They are not
 * scattered: they are here.
 *
 * What is NOT here, and would have to be found for a translation pass:
 *
 * - **Short control labels** — `Copy`, `Refresh`, `Pause`, `Start`, tab names.
 *   They sit at their point of use because a table of forty one-word entries is
 *   less readable than the buttons themselves, and they are the cheapest strings
 *   to find again (`grep` for the label).
 * - **The Rust side**, which owns four surfaces the webview cannot reach: the
 *   tray menu (`tray.rs`), the deep-link dialogs (`deeplink.rs`), the folder
 *   pickers (`main-view.ts` passes their titles to the OS), and the error
 *   sentences commands return on failure (`commands.rs`). A translation pass
 *   covers those four files and this one.
 *
 * ## The rule every sentence here obeys
 *
 * **Describe; do not argue.** The shell says what a control does, what just
 * happened, and what to do next. It does not say why any of it is good. That is
 * not modesty — the growth record (kept outside this repository, queried 2026-09-22) holds no
 * offer covering Sovrium-the-product, so a benefit claim here would have no
 * record behind it and is refused at review. Two refusals came back named, and
 * each one had a plausible sentence attached to it that is not written below: a
 * grant of rights may not be described (`[internal ref]` — never « no licence », never
 * "free forever"), and a guarantee about where data goes is a legal-class
 * statement the founder writes, not this file.
 *
 * **The AI chat editor may be described.** A third refusal once
 * stood here as "the product may not be sold on its AI toolchain". That was a
 * misreading: `[internal ref]` belongs to one service offer, for which the AI toolchain
 * is the back stage, and it still governs that offer alone. For the product,
 * the conversation is the front door ([internal ref],
 * PRODUCT.md, [internal ref]), so this file may say what the AI chat editor
 * does: that a person describes their business and the app changes. Within
 * these standing limits:
 *
 * - **No price, anywhere.** Sovrium Cloud AI is "not available yet", with a
 *   waiting list.
 * - **No claim about Sovrium Partner or Sovrium Builder.**
 * - **The assistant has no name and no persona.**
 * - **Technical details stay hidden**: no option name, no file syntax.
 * - **"Ollama" may be named. A model is named only if its licence is
 *   Apache-2.0, MIT or BSD.**
 *
 * What survives that rule is the whole of what a person actually needs: a
 * label, an instruction, and — after a refusal — the path, the message and the
 * way back.: cut the adjective,
 * keep the next action.
 */

// ---------------------------------------------------------------------------
// First run — the gallery
// ---------------------------------------------------------------------------

export const gallery = {
  title: 'Start a project',
  lead:
    'Every starting point below makes a folder on this machine, with one configuration file ' +
    'in it. Sovrium runs the app that file describes.',
  templatesHeading: 'Templates',
  otherWaysHeading: 'Other ways to start',
  openExistingNote: 'A folder that already holds an app.yaml.',
  fromUrlNote: 'A configuration published at an https address.',
  recentsHeading: 'Recent projects',
} as const

/** The create-from-template form. */
export const createForm = {
  folderLabel: 'Folder name',
  noFolderChosen: 'Choose where it should go.',
  locationPrefix: 'It will be created in',
  creating: 'Creating…',
} as const

/**
 * The create-from-address form.
 *
 * The three sentences under `safety` are the ones that matter, and they are
 * three because a person deciding whether to trust an address needs to know what
 * arrives, what does not, and what will refuse. Each is a fact about what
 * `sovrium init --from-url` does, checkable against `init-from-url.ts`.
 */
export const fromUrl = {
  title: 'Start from an address',
  lead: 'Sovrium downloads one configuration file and builds a new project around it.',
  urlLabel: 'Address of the configuration',
  urlPlaceholder: 'https://example.com/app.yaml',
  safety: [
    'The address must be https, and must end in .yaml, .yml or .json.',
    'One document is copied into your new project. Nothing is run, and a configuration ' +
      'written as TypeScript is refused outright.',
    'Sovrium records where the file came from, so you can check it later.',
  ],
  notHttps: 'That needs to be an https address.',
  /**
   * The button writes nothing: it has the engine check the address, then shows
   * the consent dialog, where the project is created. So it says what it does.
   */
  checkAction: 'Check this address',
  checking: 'Checking…',
} as const

// ---------------------------------------------------------------------------
// A bundle link — `sovrium://new?bundle=` ([internal ref] A1)
// ---------------------------------------------------------------------------

/**
 * The ONE consent dialog a bundle link gets, shown after the engine has
 * downloaded and checked the bundle, and the screen that shows the new admin's
 * password once.
 *
 * Two verdicts, and the copy keeps them apart. **Verified** means the manifest
 * is signed with Sovrium's publisher key: it says who published the bundle and
 * that it has not changed since, never that it is safe — so `verifiedNote`
 * says exactly that and no more. **Unverified** is the stronger warning (founder
 * decision D1): it states plainly that nobody can be named, then what the
 * engine did check, then the one thing left to the user. Neither verdict
 * changes the checks: every bundle is held against its manifest, executables
 * and paths outside the folder are refused, and nothing from it runs during the
 * import.
 *
 * The password is said to be shown once and saved nowhere because both are
 * true of the shell: it lives in this page's memory until the app opens, and
 * the engine keeps only its hash. The way back is a real command,
 * `sovrium admin reset-password`, rendered beside `resetHint` with the
 * account's own email.
 */
export const bundle = {
  /**
   * The fetching and refused screens serve both roads (a bundle link and a
   * configuration's address). The engine now says which road it took, and
   * `byRoad` names the thing for each: a starter app is checked file by file, a
   * configuration by what it declares. These neutral strings stay for a view
   * that carries no road, and say only what is true of both: something was
   * downloaded and checked, and nothing was added.
   */
  fetchingTitle: 'Checking it before you decide…',
  fetchingLead: (host: string): string =>
    `Downloading it from ${host} and checking what it holds. Nothing becomes a project, and ` +
    'nothing from it runs, until you agree.',
  title: 'Open this starter app?',
  documentTitle: 'Open this configuration?',
  hostLabel: 'From',
  viaLabel: (linkHost: string): string => `redirected from ${linkHost}`,
  nameLabel: 'App',
  sizeLabel: 'Size',
  verifiedBadge: 'Verified publisher',
  verifiedNote:
    'Signed with Sovrium’s publisher key, so Sovrium published it and it has not changed ' +
    'since. The signature tells you who made it, not what it does.',
  unverifiedBadge: 'Unverified publisher',
  unverifiedWarning:
    'Sovrium cannot confirm who published this app. It is not signed with Sovrium’s ' +
    'publisher key, so anyone could have made it or changed it. Every file matched the list ' +
    'the bundle came with, none is executable, none lands outside the project folder, and ' +
    'nothing from it has run. It becomes a project only if you create one — do that only if ' +
    'you trust whoever sent you the link.',
  demoData: 'Includes demo data, and an admin account to sign in with.',
  /**
   * When the project runs code. These are the sentences `sovrium init` prints
   * for the same project (`src/cli/commands/init-code-notice.ts`), word for
   * word, so the window and the terminal say one thing.
   */
  containsCode: 'This project contains code — read it before you start it.',
  codeStep: (automation: string, step: string): string =>
    `The automation ${automation} runs TypeScript in its step ${step}, with the access the project has.`,
  folderLabel: 'Folder name',
  importAction: 'Create project',
  importing: 'Creating…',
  cancel: 'Cancel',
  refusedTitle: 'Sovrium refused to open it',
  refusedLead: (host: string): string =>
    `What came from ${host} failed a check, so nothing was added and nothing from it ran. ` +
    'If you expected it to work, send this reason to whoever gave you the address:',
  close: 'Close',
  byRoad: {
    bundle: {
      fetchingTitle: 'Checking this starter app before you decide…',
      fetchingLead: (host: string): string =>
        `Downloading the starter app from ${host} and checking every file it holds. Nothing ` +
        'becomes a project, and nothing from it runs, until you agree.',
      refusedTitle: 'Sovrium refused to open this starter app',
      refusedLead: (host: string): string =>
        `The starter app from ${host} failed a check, so nothing was added and nothing from it ` +
        'ran. If you expected it to work, send this reason to whoever gave you the link:',
    },
    document: {
      fetchingTitle: 'Checking this configuration before you decide…',
      fetchingLead: (host: string): string =>
        `Downloading the configuration from ${host} and checking what it declares. Nothing ` +
        'becomes a project, and nothing from it runs, until you agree.',
      refusedTitle: 'Sovrium refused to open this configuration',
      refusedLead: (host: string): string =>
        `The configuration from ${host} failed a check, so nothing was added and nothing from ` +
        'it ran. If you expected it to work, send this reason to whoever gave you the address:',
    },
  },
  credentialsTitle: 'Your project is ready',
  credentialsLead:
    'Sign in to your app with this account. This is the only time the password is shown, ' +
    'and it is not saved anywhere — copy it before you go on.',
  emailLabel: 'Email',
  passwordLabel: 'Password',
  copyPassword: 'Copy password',
  copied: 'Copied',
  resetHint: 'If you lose it, this command sets a new one:',
  credentialsDone: 'Open the app',
  demoDataFailed:
    'The project was created, but its demo data could not be loaded, so the app starts ' +
    'without it. To try again, open the link once more and choose a new folder. The reason:',
} as const

// ---------------------------------------------------------------------------
// Running, and not running
// ---------------------------------------------------------------------------

export const status = {
  starting: {
    title: 'Starting…',
    lead: 'Reading the configuration and opening the database. The first run takes longer.',
  },
  restarting: {
    title: 'Restarting',
    lead: (attempt: number): string =>
      `Sovrium stopped on its own and is starting again — attempt ${String(attempt)} of 3.`,
  },
  paused: {
    title: 'Paused',
    lead: 'Nothing is running. Your project folder is exactly as you left it.',
    action: 'Start again',
  },
  inBrowser: {
    title: 'Running in your browser',
    lead: (port: number): string =>
      `Your app is on port ${String(port)}. This window stays out of the way because ` +
      '“open in your browser instead” is switched on in settings.',
    action: 'Open the app',
  },
  failed: {
    title: 'Your app could not start',
    lead: 'Something stopped it from opening. Try again; if it keeps happening, the log in Settings says why.',
  },
} as const

/**
 * The engine's own verdict on the last save, from `status.json`.
 *
 * This is the copy the whole status channel exists for. A refused save leaves a
 * perfectly healthy server answering a perfectly good page, so every signal the
 * user has says "fine" while the file they just edited sits on disk unread. The
 * sentences below are the only place that is said.
 *
 * `kept` is the important one and it is deliberately reassuring first and
 * corrective second: nothing broke, nothing stopped, and the change simply did
 * not take. `down` is the opposite — it leads with the outage, because that is
 * the fact that changes what the user should do next.
 */
export const verdict = {
  kept: {
    title: 'Your last change was not applied',
    lead:
      'Sovrium could not load the configuration as it now stands, so it kept running the ' +
      'version it already had. Nothing stopped, and nothing was lost — the file on disk is ' +
      'still yours to fix.',
  },
  rolledBack: {
    title: 'Sovrium went back to the previous configuration',
    lead:
      'The new configuration could not start, so Sovrium restarted the one that was working. ' +
      'Your app is answering again, running the version from before your last change.',
  },
  down: {
    title: 'Nothing is running',
    lead:
      'The new configuration could not start, and neither could the one before it. Your app ' +
      'is not answering until the configuration loads.',
  },
  findingsHeading: 'What it could not read',
  acceptedPrefix: 'Accepted here:',
  copyFindings: 'Copy these details',
  copyHint: 'Paste them to your AI and it can fix the file.',
  /** Shown when the engine reported a refusal but named nothing. */
  noFindings: 'The engine did not say which part of the file it stumbled on. The log has more.',
} as const

// ---------------------------------------------------------------------------
// Settings — Project
// ---------------------------------------------------------------------------

export const project = {
  noProject: 'No project',
  machineHeading: 'This machine',
  portNote:
    'Leave this blank and Sovrium takes whatever port is free. Set one to get the same ' +
    'address every time.',
  portSaved: 'Saved. The new port is used the next time this project starts.',
  portInvalid: 'A port has to be a whole number between 1024 and 65535.',
  browserToggle: 'Open in your browser instead of this window',
  updatesToggle: 'Check for Sovrium updates',
  /**
   * The phone-home disclosure [internal ref] D8 requires.
   *
   * Three facts, in the order a person asks them: what is contacted, what is
   * sent, and how to stop it. It describes requests this shell's own code makes
   * — `tauri.conf.json` names the endpoint — and claims nothing beyond them.
   */
  updatesNote:
    'This asks sovrium.com/desktop/latest.json for the current version number, and sends ' +
    'nothing about you, your project or your configuration. Switch it off and the app ' +
    'contacts nothing at all. The engine running your project makes no such request either ' +
    'way.',
} as const

// ---------------------------------------------------------------------------
// Settings — Your computer
// ---------------------------------------------------------------------------

/**
 * The per-app switch over what an app does on this computer ([internal ref] D1).
 *
 * It names only what the app can do today: show notifications, keep the
 * computer awake, open web pages and documents, and use the folders the person
 * chose under "Folders" (while it is off, the shell sends the engine no folder
 * at all). The clipboard is a later wave; a sentence promising to stop it would
 * describe a control over nothing. The note says both positions, that the rest
 * of the app is untouched, that the switch is this app's alone, and the one
 * visible consequence of a flip: the app reloads. The refusals the engine
 * records point back here by `title`, and to the folders panel by
 * `folders.title`, so renaming either heading means renaming them too
 * (`desktop/src-tauri/src/computer_host.rs`, `mod copy`).
 */
export const computer = {
  title: 'Your computer',
  toggle: 'Let this app act on your computer',
  note:
    'When this is on, the app can show you notifications, keep your computer awake while it ' +
    'works, open web pages and documents for you, and use the folders you choose below. When ' +
    'it is off, it does none of these, and everything else in the app works as before. This ' +
    'setting is for this app only. Changing it reloads the app.',
  noProject: 'No project is open. Each app has its own setting here once it is open.',
  readFailed: (reason: string): string => `This setting could not be read. ${reason}`,
  /** After a flip. `reloading` is false when the app was not running. */
  turnedOn: (name: string, reloading: boolean): string =>
    reloading
      ? `${name} may act on your computer again. It is reloading.`
      : `${name} may act on your computer again, from the next time it starts.`,
  turnedOff: (name: string, reloading: boolean): string =>
    reloading
      ? `${name} no longer acts on your computer. It is reloading.`
      : `${name} will not act on your computer, from the next time it starts.`,
  notChanged: (reason: string): string => `The setting was not changed. ${reason}`,
  /** When the project has no display name. */
  thisApp: 'This app',
} as const

/**
 * The open app's folders ([internal ref] D5). A config names a folder; the person
 * chooses which folder of this computer each name means, here, through the
 * system's folder picker.
 *
 * The name is the app's own word and is shown as it is, in quotes in a
 * sentence. Each notice says what changed and, when it stops something, what
 * stops; each refusal says why and what to pick instead. The engine's refusals
 * point here by `title` (`computer_host.rs`, `mod copy`).
 */
export const folders = {
  title: 'Folders',
  lead:
    'The app refers to each folder below by a name. Choose which folder on your computer each ' +
    'name means. The app can read, change and open files only in the folders you choose here.',
  /** Under the lead while "Let this app act on your computer" is off. */
  accessOff:
    'Acting on your computer is off for this app, so it uses none of these folders until you ' +
    'turn it back on above.',
  notKnown: 'Start the app once to see the folders it uses.',
  notKnownMore: 'Start the app once to see every folder it uses.',
  none: 'This app does not use any folder on your computer.',
  notChosen: 'No folder chosen yet',
  unavailable: 'Not found right now. Reconnect the drive it is on, or choose the folder again.',
  unused: 'The app no longer uses this name. Remove it to forget the folder.',
  choose: 'Choose a folder',
  change: 'Change',
  remove: 'Remove',
  /** Accessible names: the visible word, then which folder it acts on. */
  chooseFor: (name: string): string => `Choose a folder for "${name}"`,
  changeFor: (name: string): string => `Change the folder for "${name}"`,
  removeFor: (name: string): string => `Remove the folder for "${name}"`,
  pickerTitle: (name: string): string => `Choose the folder for "${name}"`,
  granted: (name: string): string => `"${name}" now means the folder you chose.`,
  removed: (name: string): string =>
    `"${name}" no longer means a folder. Steps that use it stop until you choose one again.`,
  refused: {
    root: 'That is the whole disk. Choose a folder inside it.',
    home: 'That is your whole home folder. Choose a folder inside it, such as Documents.',
    system: 'That folder belongs to the system. Choose one of your own folders.',
    hidden: 'That folder holds settings and keys of other programs. Choose another one.',
    project: 'That folder holds the app itself, or sits inside it. Choose a folder outside it.',
    settings:
      'That folder holds Sovrium itself or its settings, or sits inside them. Choose another one.',
    'other-app':
      'That folder holds another Sovrium app, or sits inside one, and its files are that ' +
      "app's. Choose a folder outside it.",
    'too-many':
      'This app already has as many folders as it can take. Remove one you no longer need, ' +
      'then choose this one again.',
    unavailable: 'That folder could not be opened. Choose another one.',
  },
  failed: (reason: string): string => `The folder was not changed. ${reason}`,
  readFailed: (reason: string): string => `The folders could not be read. ${reason}`,
} as const

/**
 * The open app's quick actions ([internal ref] W5): which of its hand-started
 * actions sit in Sovrium's menu, and one keyboard shortcut.
 *
 * A setting of Sovrium on this computer, and the copy says so: nothing here
 * changes the app, and the app online behaves as it did. An action is the
 * app's own label, shown as it is, in quotes in a sentence. Each refusal of
 * the shortcut says why and what to do next, and a refused one always says
 * the previous shortcut still works, since it does. `mac` picks the system's
 * own words: the menu bar and Command, or the system tray and Ctrl.
 */
export const quickActions = {
  title: 'Quick actions',
  lead: (mac: boolean): string =>
    `Start this app's actions without opening it: from Sovrium's menu in ` +
    `${mac ? 'the menu bar' : 'the system tray'}, or with a keyboard shortcut. Sovrium keeps ` +
    'these choices on this computer. The app itself does not change.',
  notRunning:
    'The app is not running, so the actions you can start are not known. Start it to change ' +
    'these choices.',
  signedOut:
    'You are signed out of the app, so the actions you can start are not known. Sign in to it ' +
    "in Sovrium's window, then come back here to change these choices.",
  noneAvailable: 'This app has no actions you can start by hand.',
  /** When the app did not say whether someone is signed in. */
  noneAvailableUnsure:
    "No actions to show. Sign in to the app in Sovrium's window to see the ones you can start " +
    'by hand. If you are signed in already, this app has none.',
  needsInput: 'Asks for information first, so it opens the app instead of starting.',
  menuHeading: 'In the menu',
  menuNote: (max: number): string =>
    `Up to ${String(max)} actions, in this order. Each one runs as you, as if you started it ` +
    'in the app.',
  menuEmpty: 'Nothing in the menu yet.',
  gone: 'You can no longer start this one from here. It leaves the menu at your next change.',
  othersHeading: 'Actions you can add',
  full: (max: number): string =>
    `The menu holds ${String(max)} actions, the most it can. Remove one to add another.`,
  add: 'Add',
  remove: 'Remove',
  up: '↑',
  down: '↓',
  /** Accessible names: the visible word, then which action it acts on. */
  addFor: (label: string): string => `Add "${label}" to the menu`,
  removeFor: (label: string): string => `Remove "${label}" from the menu`,
  upFor: (label: string): string => `Move "${label}" up`,
  downFor: (label: string): string => `Move "${label}" down`,
  added: (label: string): string => `"${label}" is now in the menu.`,
  removed: (label: string): string => `"${label}" is no longer in the menu.`,
  moved: (label: string, position: number): string =>
    `"${label}" is now number ${String(position)} in the menu.`,
  menuFailed: (reason: string): string => `The menu was not changed. ${reason}`,
  shortcutHeading: 'Keyboard shortcut',
  shortcutNote:
    'One shortcut, for one action. It works from any app while this one is open in Sovrium.',
  noShortcut: 'No shortcut yet.',
  /** After the keys, in "⌘⇧I starts "Send invoices"". */
  starts: (label: string): string => `starts "${label}"`,
  shortcutGone:
    'You can no longer start this action from here, so the shortcut does nothing. Change it or ' +
    'remove it.',
  addShortcut: 'Add a shortcut',
  change: 'Change',
  changeShortcut: 'Change the shortcut',
  removeShortcut: 'Remove the shortcut',
  actionLabel: 'Action',
  keysLabel: 'Keys',
  record: 'Record keys',
  recordAgain: 'Record again',
  recording: 'Press the keys…',
  recordHint: (mac: boolean): string =>
    mac
      ? 'Hold Command, Control or Option, then press a letter, a number or a function key. ' +
        'Escape stops recording.'
      : 'Hold Ctrl, Alt or the Windows key, then press a letter, a number or a function key. ' +
        'Escape stops recording.',
  noKeys: 'Record the keys first.',
  save: 'Save shortcut',
  saving: 'Saving…',
  cancel: 'Cancel',
  /** The four answers to a new shortcut, and the one to removing it. */
  set: (keys: string, label: string): string => `Shortcut saved: ${keys} starts "${label}".`,
  cleared: 'The shortcut is removed.',
  invalid: (mac: boolean): string =>
    mac
      ? 'Sovrium cannot use that combination. Hold Command, Control or Option (Shift alone is ' +
        'not enough), then press a letter, a number or a function key.'
      : 'Sovrium cannot use that combination. Hold Ctrl, Alt or the Windows key (Shift alone is ' +
        'not enough), then press a letter, a number or a function key.',
  taken: (keys: string, hadOne: boolean): string =>
    `Your computer or another app already uses ${keys}. Pick another combination.` +
    (hadOne ? ' Your previous shortcut still works.' : ''),
  notStartable: 'You can no longer start that action from here. Pick another one.',
  shortcutFailed: (reason: string): string => `The shortcut was not changed. ${reason}`,
  readFailed: (reason: string): string => `The quick actions could not be read. ${reason}`,
} as const

// ---------------------------------------------------------------------------
// Settings — Connect your AI
// ---------------------------------------------------------------------------

/**
 * The most load-bearing copy in the app, and the most constrained.
 *
 * It has to get a non-technical person from "I have a folder" to "my assistant
 * can read my app" — and it has to do that without arguing that any of it is a
 * good idea, and without over-promising what the assistant can do. By default
 * the tools are reads; "Let my AI edit" adds the write tools, which only ever
 * write configuration files in the project folder. An assistant that believes
 * it can do more than it can will report an edit it never made, which is the
 * failure this whole design is built to avoid, so `canDo` and `cannotDo` are a
 * pair, both switch states are described, and neither ships without the other.
 *
 * The client syntax is NOT invented here: the in-binary manual's
 * `src/docs/guides/connect-desktop-ai.md` and `src/cli/commands/mcp-write.docs.md`
 * are the source of truth, and the snippets are built in Rust from one command
 * and one argument list so the two forms cannot drift apart.
 */
export const ai = {
  title: 'Connect your AI',
  lead:
    'Your project is a folder with a configuration file in it. Point the AI assistant you ' +
    'already use at that folder, and it can read the file, check it, and tell you what ' +
    'Sovrium made of it.',
  mechanism:
    'Your assistant runs the Sovrium command on this machine and talks to it over a pipe. ' +
    'There is no key to enter and no field here to enter one in.',
  folderStep: 'The folder to point it at',
  clientStep: 'Set up your assistant',
  clientHint:
    'Every client reads the same values: a command and its arguments, plus one environment ' +
    'variable when “Let my AI edit” is on.',
  clients: {
    'claude-code': {
      label: 'Claude Code',
      instruction: 'Run this once in a terminal. The double dash is required.',
    },
    'claude-desktop': {
      label: 'Claude Desktop',
      instruction: 'Add this to claude_desktop_config.json, then restart the app.',
    },
    cursor: {
      label: 'Cursor',
      instruction:
        'Add this to .cursor/mcp.json in the project, or ~/.cursor/mcp.json for all of them.',
    },
  },
  canDoHeading: 'What it can do',
  canDo: [
    'Read your configuration, with any secret in it replaced by a placeholder.',
    'Check the configuration and get back exactly what Sovrium objected to.',
    'Look up what a setting accepts, so it writes something valid the first time.',
    'See whether your app is running, and whether the last save was applied.',
  ],
  cannotDoHeading: 'What it cannot do',
  cannotDo:
    'It changes nothing through this connection unless you turn on “Let my AI edit”, which is ' +
    'off by default. Without it, your assistant edits the file in the folder like any other ' +
    'file, and Sovrium reloads when it saves. With it, your assistant can also list, read, ' +
    'replace and undo your configuration files through the connection, and Sovrium checks ' +
    'each edit before it reaches the disk. Even then it only writes configuration files in ' +
    'this folder. It never edits the records in your app, and none of this works over the ' +
    'network. An edit that would drop a column, and the data in it, needs your agreement first.',
  writeToggle: 'Let my AI edit',
  writeToggleHint:
    'Lets your assistant change the configuration through this connection, for this project ' +
    'only. After changing it, copy the snippet again and restart your assistant.',
  writeUnsupported:
    'Not available for this project. Its configuration is app.ts, and only .yaml, .yml and ' +
    '.json files can be edited this way.',
  /** Shown only when the bundled engine does not answer `sovrium mcp`. */
  unavailable:
    'The engine installed here does not answer this command, so the snippet will not work ' +
    'yet. That usually means an update reached the window but not the engine — reinstalling ' +
    'Sovrium puts the two back in step.',
  copied: 'Copied',
  copyFailed: 'Could not copy',
  /**
   * "Connect Claude Desktop" ([internal ref] A2): the one place the shell writes a
   * file that is not its own. The confirmation is a list of consequences, not a
   * warning — which file, which entry, whether it lets the assistant edit,
   * where the backup goes, and what is left alone — so a person can say yes
   * knowing exactly what changes. Every outcome ends on the next step: restart
   * Claude Desktop, or copy the entry by hand.
   */
  desktopConnect: {
    action: 'Connect Claude Desktop',
    updateAction: 'Update Claude Desktop',
    hint:
      'Sovrium can add this project to the settings file of Claude Desktop for you. You see ' +
      'the exact change before anything is written.',
    confirmTitle: 'Add this project to Claude Desktop?',
    updateTitle: 'Update this project in Claude Desktop?',
    rewriteOffer:
      'You changed “Let my AI edit”. Claude Desktop still has the previous entry until you ' +
      'update it.',
    fileLabel: 'File it changes',
    entryLabel: 'Entry it adds or replaces',
    backupLabel: 'Backup of the current file',
    writesOn:
      'AI edits are on. The entry sets MCP_CONFIG_WRITE, so Claude can change your ' +
      'configuration through it.',
    writesOff:
      'AI edits are off. Claude can read and check your configuration, and change nothing ' +
      'through it.',
    noFileYet: 'There is no file yet, so nothing to back up. It is created with only this entry.',
    keepsOthers:
      'Every other server and setting in the file stays as it is. Only the indentation may ' +
      'change.',
    confirm: 'Write the entry',
    cancel: 'Cancel',
    working: 'Writing…',
    written: 'Written. Restart Claude Desktop to use this project.',
    unchanged:
      'Claude Desktop already has this exact entry, so nothing was written. If the project ' +
      'does not appear there, restart Claude Desktop.',
    changed:
      'The file changed while this was open, so nothing was written. This is what would be ' +
      'written now.',
    refused: (reason: string): string =>
      `${reason} Nothing was written. Add the entry by hand instead: copy the block below into ` +
      'the file, then restart Claude Desktop.',
  },
} as const

// ---------------------------------------------------------------------------
// Settings — Logs
// ---------------------------------------------------------------------------

export const logs = {
  title: 'What Sovrium said',
  lead: 'Everything the engine has written since it started. The first place to look when a change did not appear.',
  empty: 'Nothing logged yet.',
  checkAction: 'Check the configuration',
  checking: 'Checking…',
  valid: 'The configuration is valid.',
  refusedSilently: 'The configuration was refused, without saying why. The log above has more.',
  versionMatched: (version: string): string => `Sovrium ${version}.`,
  versionMismatch: (shell: string, engine: string): string =>
    `This window is ${shell} and the engine is ${engine}. They ship together, so a mismatch ` +
    'usually means an update reached one half only. Reinstalling puts them back in step.',
} as const

// ---------------------------------------------------------------------------
// Settings — Advanced
// ---------------------------------------------------------------------------

/**
 * Undo, and the reset.
 *
 * `undo.lead` has to explain a history the user never asked for and has never
 * seen, in one sentence, before they press a button that overwrites the file
 * they have been working on. `reset.kept` is the load-bearing half of the
 * destructive one: what a person needs before confirming is not a warning, it is
 * the list of what survives.
 */
export const advanced = {
  undo: {
    title: 'Undo a change',
    lead:
      'Sovrium keeps a copy of your configuration every time it loads one successfully. ' +
      'Going back replaces the file in your folder with the previous copy, and your app ' +
      'reloads.',
    action: 'Go back one version',
    /** When there is somewhere to go. */
    target: (when: string): string => `The version before your last change is from ${when}.`,
    /** One snapshot: the running one, and nothing behind it. */
    onlyCurrent:
      'There is nothing to go back to yet. Sovrium has recorded only the configuration it ' +
      'is running now; the next successful change gives you a version to return to.',
    none:
      'There is nothing to go back to yet. Sovrium records a version each time it loads ' +
      'your configuration successfully.',
    restored: (when: string): string =>
      `Put back the version from ${when}. Sovrium is reloading it now.`,
    kept: (count: number): string =>
      count === 1 ? '1 version kept.' : `${String(count)} versions kept.`,
  },
  reset: {
    title: 'Reset to the template',
    lead:
      'This replaces your configuration file with a fresh copy of the template this project ' +
      'started from.',
    kept:
      'Your data, your uploaded files and everything else in the folder are untouched. Only ' +
      'app.yaml is replaced — and every change you or your assistant made to it is lost.',
    noTemplate: 'This project did not start from a template, so there is nothing to reset it to.',
    action: 'Replace the configuration',
    confirmTitle: 'Reset to the template?',
    confirmBody:
      'app.yaml is replaced with a fresh copy of the template. Every change made to it is ' +
      'lost. Your data is not affected.',
    done: 'The configuration was reset. Sovrium is reloading it now.',
  },
} as const

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

export const common = {
  dismiss: 'Dismiss',
  revealFolder: 'Reveal folder',
  revealProject: 'Reveal project folder',
  openSettings: 'Open settings',
  tryAgain: 'Try again',
  back: 'Back',
  loading: 'Loading…',
  /** The last resort, when Rust threw something that is not a sentence. */
  unknownError: 'Something went wrong. The log in Settings has the detail.',
} as const
