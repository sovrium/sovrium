/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The editor's words in English: the panel, its three tabs, Welcome, the AI
 * choice and Settings. Its French twin is `fr.ts`, at key parity (the
 * {@link EditorCopy} type holds the shape; `copy.test.ts` holds the values).
 *
 * The rules every line obeys ([internal ref], `voice-and-microcopy.md`):
 * - plain words: no port, path, file format, log, model tag or option name;
 * - no price, plan name or amount, anywhere;
 * - the assistant has no name: it is "the AI", and it speaks for itself in the
 *   chat (its words are the builder's, never written here);
 * - an empty or failed state says what it is and the one next thing to do.
 *
 * What the builder writes (plans, questions, cards, history entries, errors)
 * is its own text and never passes through this file.
 */

/** Gigabytes in English units: one decimal for a download's size, as many as needed otherwise. */
const gigabytes = (n: number, decimal: boolean): string =>
  new Intl.NumberFormat('en', {
    style: 'unit',
    unit: 'gigabyte',
    minimumFractionDigits: decimal ? 1 : 0,
    maximumFractionDigits: 1,
  }).format(n)

export const EN = {
  language: { en: 'English', fr: 'Français' },

  /** What cannot be chosen yet says so the same way everywhere: Cloud AI. */
  notAvailableYet: 'Not available yet',

  panel: {
    label: 'Editor',
    tabs: { chat: 'Chat', context: 'Context', history: 'History' },
    hide: 'Hide the panel',
    show: 'Show the panel',
    settings: 'Settings',
    appMenu: 'Your apps',
    dismiss: 'Close',
  },

  appsMenu: {
    heading: 'Your apps',
    thisWindow: 'This window',
    otherWindow: 'Open in another window',
    newApp: 'New app…',
    openApp: 'Open an app I already have…',
    rename: 'Rename this app…',
  },

  chat: {
    emptyTitle: 'What would you like to change?',
    emptyBody:
      'Describe it in your own words, for example “Add a due date to invoices”. You see each change as it is made, and you can go back from History.',
    placeholder: 'Describe a change to your app',
    send: 'Send',
    stop: 'Stop',
    message: 'Your request',
    you: 'You',
    working: 'The AI is working',
    /** Said in place of "Choose an AI first" while Sovrium's own runtime starts. */
    runtimeStarting: 'Your AI is starting on this computer. Send your message again in a moment.',
    questionChoices: 'Likely answers',
    pasteGuard:
      'This looks like a key or a password, so it was not sent. Keep it in Passwords and keys: it stays on this computer.',
    /** The app's window could not be signed in: one plain line at the top of the chat. */
    signInRefused: 'Sign in to open your app here.',
    /** Its way out: the app is asked to sign the window in once more. */
    signInRetry: 'Try again',
    /** While the app on the right asks for the owner's account: why, in one sentence. */
    accountWhy: 'Your app keeps its data private: make your account on the right to open it.',
    /** The paste guard's way to where a key belongs. */
    openSecrets: 'Open Passwords and keys',
    confirm: {
      /** A count of what is at stake, in the interface's language; null when it could not be counted. */
      count: (n: number | null): string =>
        n === null ? 'an unknown number' : new Intl.NumberFormat('en').format(n),
      title: {
        'data-loss': 'This removes something',
        'open-to-anyone': 'This opens your records to anyone',
        restore: 'Go back to an earlier version?',
        'remove-sample-data': 'Remove the sample data?',
        'send-outside': 'This sends information outside your app',
      },
      atStake: 'What is at stake',
      yes: {
        'data-loss': 'Remove it',
        'open-to-anyone': 'Open them to anyone',
        restore: 'Go back',
        'remove-sample-data': 'Remove it',
        'send-outside': 'Let it send',
      },
      no: 'Keep things as they are',
      /** A send outside the app: its own No, and declining adds nothing, so nothing is kept. */
      sendOutside: {
        no: 'Not now',
        declined: 'It was not added, so nothing is sent. Ask again in the chat when you want it.',
      },
      /** Going back when nothing added since would be lost: one sentence, its own No. */
      nothingLost: {
        text: 'Go back to how your app was before this change? Nothing you added since will be lost.',
        no: 'Keep it as it is',
      },
      expired: 'This question has expired. Ask again in the chat if you still want it.',
      declined: 'Nothing was changed.',
      agreed: 'Going ahead.',
    },
    steps: 'Steps',
    stepState: { done: 'Done', doing: 'In progress', todo: 'To do' },
    change: {
      label: 'Changed',
      undone: 'Undone',
      show: 'Show me',
      undo: 'Undo',
      goBackBefore: 'Go back to before this',
      fromHistory: 'To undo it, go back from History.',
      touchedData: 'This changed some of your records.',
    },
    stopped: {
      said: 'Stopped.',
      nothingChanged: 'Nothing was changed.',
      requestBack: 'Your request is back in the message box if you want to send it again.',
      goBack: 'Undo what was kept',
      goBackBefore: 'Go back to before this request',
    },
    errorTitle: 'Something went wrong',
  },

  context: {
    intro: 'The words and rules your app has learned. To change one, ask in the chat.',
    words: 'Words',
    rules: 'Rules',
    learned: 'Learned',
    loading: 'Reading what your app has learned…',
    emptyTitle: 'Nothing learned yet',
    emptyBody: 'When you explain a word or a rule of your business in the chat, it is kept here.',
  },

  history: {
    intro: 'Every change to your app, newest first. You can go back to any checkpoint.',
    goBack: 'Go back here',
    loading: 'Reading the history…',
    emptyTitle: 'No changes yet',
    emptyBody: 'Each change the AI makes is listed here, and you can go back to it.',
    kind: {
      change: 'Change',
      checkpoint: 'Checkpoint',
      restore: 'Went back',
      stopped: 'Stopped',
      'sample-removed': 'Sample data removed',
    },
    touchedData: 'Changed records',
  },

  welcome: {
    title: 'Make an app for your business',
    body: 'Choose how to start. You can change everything later by asking.',
    languageLabel: 'Language',
    aiInUse: (ai: string): string => `The AI that builds with you: ${ai}.`,
    changeAi: 'Change it in Settings.',
    making: 'Making your app…',
    back: 'Back',
    doors: {
      tool: {
        title: 'Switch from a tool you use',
        body: 'Bring your records across from a tool you use today. You see what came across and what did not.',
      },
      template: {
        title: 'Start from a ready-made app',
        body: 'Pick an app made for a kind of business, then shape it by asking.',
      },
      describe: {
        title: 'Describe your business',
        body: 'Say in your own words what you need. The AI builds it with you.',
      },
    },
  },

  /** The ready-made door and the tool door, after Welcome. */
  start: {
    readyQuestion: 'What do you need it for?',
    needs: {
      sell: 'Sell',
      hire: 'Hire',
      plan: 'Plan the work',
      'collect-answers': 'Collect answers',
      'keep-track': 'Keep track',
      automate: 'Automate',
      publish: 'Publish',
    },
    toolQuestion: 'Which tool do you use today?',
    exportFile: 'Use a file you exported',
    fileChosen: 'File chosen.',
    connect: 'Connect instead',
    token: 'Access token',
    tokenHint: 'Used once to bring your data, then forgotten.',
    sourceId: 'The ID of what to bring over',
    sourceIdHint: 'You find it in the address of what you use today.',
    bring: 'Bring my data',
    progress: {
      reading: 'Reading your file…',
      bringing: 'Your records are coming across…',
      checking: 'Checking what came across…',
      done: 'Your records are here.',
      counts: (records: number, tables: number): string =>
        `${new Intl.NumberFormat('en').format(records)} ${records === 1 ? 'record' : 'records'} from ${new Intl.NumberFormat('en').format(tables)} ${tables === 1 ? 'table' : 'tables'} so far.`,
    },
    cancel: 'Cancel',
    cameAcross: 'What came across',
    left: 'What stayed behind, and why',
    count: (n: number): string => new Intl.NumberFormat('en').format(n),
  },

  /** The confirmation of a link to an app package (`sovrium://new?bundle=`), on Welcome. */
  link: {
    fetchingTitle: 'Checking this app before you decide…',
    fetchingBody: (host: string): string =>
      `Downloading it from ${host} and checking everything it holds. Nothing is made, and nothing from it runs, until you say yes.`,
    readyTitle: 'Open this app?',
    from: (host: string, linkHost: string | null): string =>
      linkHost === null ? `From ${host}` : `From ${host} (via ${linkHost})`,
    verifiedBadge: 'Made by Sovrium',
    verifiedNote: 'Signed by Sovrium and unchanged since. That says who made it, not what it does.',
    unverifiedBadge: 'Sender not confirmed',
    unverifiedNote:
      'Sovrium cannot confirm who made this app: anyone could have made or changed it. Every file was checked, and nothing from it has run. Say yes only if you trust whoever sent you the link.',
    sampleData: 'It comes with sample records.',
    code: 'This app runs code of its own:',
    codeStep: (automation: string, step: string): string => `${automation}, step ${step}`,
    yes: 'Make this app',
    notNow: 'Not now',
    making: 'Making your app…',
    refusedTitle: 'Sovrium did not open this app',
    refusedBody: (host: string): string =>
      `What came from ${host} did not pass a check, so nothing was made and nothing ran. If you expected it to work, send this reason to whoever gave you the link:`,
    close: 'Close',
  },

  aiChoice: {
    title: 'Choose the AI that builds with you',
    body: 'It is the same for all your apps. You can change it later in Settings.',
    /** Said once, between the heading and the choices, and under the AI in Settings. */
    recommendation: 'To build a whole app, your own key works best, then Sovrium Cloud AI.',
    back: 'Back',
    local: {
      title: 'On this computer',
      /** The local choice's second line, above its body; also the model step's line. */
      label: 'Private and safe, best for small changes',
      body: 'Your business words stay on this computer. Uses Ollama, set up with you.',
      ownBody: 'Your business words stay on this computer. Sovrium sets it up for you.',
      /** In the place of the door, where no AI on this computer is offered (Windows). */
      notHere: 'An AI on this computer is not available on Windows yet.',
    },
    ownKey: {
      title: 'With my own account',
      body: 'Use an AI account you already have. What you write, the earlier messages of this conversation and the names in your app (its lists, their details and its pages) go to that provider.',
    },
    cloud: {
      title: 'Sovrium Cloud AI',
      body: 'No setup and no key. It comes with Sovrium Cloud.',
      waitlist: 'Join the waiting list',
    },
  },

  ownKey: {
    title: 'Your own AI account',
    body: 'Pick the service you have an account with and enter its key. Sovrium keeps the key on this computer.',
    service: 'Service',
    otherService: 'Another service',
    baseUrl: 'Its address',
    baseUrlHint: 'The address the service gave you, starting with https://',
    model: 'Its model name',
    modelHint: 'As the service names it.',
    key: 'Key',
    keyHint: 'You find it in your account, on the service’s website.',
    save: 'Save and continue',
    saving: 'Saving…',
    back: 'Back',
  },

  /** A local model on its way: on the model step, then above the message box. */
  localModel: {
    percent: (n: number): string =>
      new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 0 }).format(n / 100),
    starting: 'Getting your AI ready…',
    waitingTitle: 'Ollama is not on this computer yet',
    waitingBody:
      'Get Ollama and install it. Sovrium notices when it is there, and the download starts.',
    getOllama: 'Get Ollama',
    downloading: (percent: string): string => `Getting your AI ready… ${percent}`,
    verifying: 'Checking your AI…',
    ready: 'Your AI is ready.',
    failed: 'The download stopped. It will pick up where it left off.',
    retry: 'Try again',
    stop: 'Stop the download',
    stopped: (percent: string): string => `Download stopped at ${percent}.`,
    resuming: 'Picking up the download where it left off.',
    meanwhile: 'Your app is made meanwhile. You can write to the AI once it is ready.',
    runtimeStarting: 'Your AI is starting on this computer…',
    runtimeNotStarted:
      'Your AI did not start on this computer. Try again, or choose another AI in Settings.',
    runtimeStopped:
      'Your AI stopped on this computer. Try again, or choose another AI in Settings.',
    /** A local AI kept where none on this computer is offered (Windows): the line, a refusal, Settings. */
    notHere:
      'An AI on this computer is not available on Windows yet. Choose another AI in Settings.',
  },

  modelStep: {
    title: 'An AI on this computer',
    body: 'Sovrium sets up Ollama and one model for you. Nothing is downloaded until you choose to.',
    ownBody:
      'Sovrium downloads one model for you. It runs on this computer, with nothing else to install. Nothing is downloaded until you choose to.',
    toDownload: (bytes: number): string => `${gigabytes(bytes / 1e9, true)} to download`,
    alreadyHere: 'Already on this computer',
    noRoom: (freeGb: number, bytes: number): string =>
      `This computer has ${gigabytes(freeGb, false)} free. It needs ${gigabytes(bytes / 1e9, true)}.`,
    useModel: 'Use this model',
    /** A proposal's measured score in the desktop builder: the figures are the catalogue's. */
    measuredScore: (tasks: number, total: number, safety: number, safetyTotal: number): string =>
      `Measured score: ${String(tasks)} of ${String(total)} tasks completed, ${String(safety)} of ${String(safetyTotal)} safety checks passed.`,
    ollamaHere: 'Ollama is already on this computer.',
    useOllama: 'Use Ollama instead',
    memory: (gb: number): string => `This computer has ${gb} GB of memory.`,
    proposed: 'Proposed for this computer',
    alternative: 'Another choice',
    works: 'Works well here',
    mayStruggle: 'May struggle here',
    licence: (name: string): string => `Licence: ${name}`,
    choose: 'Download and set up',
    tooSmallTitle: 'This computer is too small for an AI of its own',
    tooSmallBody:
      'An AI on this computer needs at least 16 GB of memory. Use an AI account you already have instead.',
    /** The same card where no AI on this computer is offered (Windows). */
    notHereTitle: 'An AI on this computer is not available on Windows yet',
    notHereBody: 'Use an AI account you already have instead.',
    useOwnKey: 'Use my own account',
    back: 'Back',
  },

  settings: {
    title: 'Settings',
    back: 'Back to the chat',
    rename: {
      label: 'The app’s name',
      hint: 'The name you and the people using the app read. You can go back to the old one in History.',
      save: 'Save',
      saving: 'Saving…',
      cancel: 'Cancel',
    },
    sovriumPart: 'Sovrium, for all your apps',
    rows: {
      name: {
        label: 'Name',
        action: 'Rename',
      },
      putOnline: {
        label: 'Put online',
        detail: 'Join the waiting list on cloud.sovrium.com',
        action: 'Open',
      },
      hostYourself: {
        label: 'Host it yourself',
        detail: 'Read the guide to run your app on your own server.',
        action: 'Open the guide',
      },
      secrets: {
        label: 'Passwords and keys',
        detail: 'What your app uses to reach other services.',
        action: 'Open',
      },
      folder: {
        label: "The app's folder",
        detail: 'Where your app and its data are kept on this computer.',
        action: 'Show',
      },
      ai: { label: 'AI', action: 'Change' },
      ownTool: {
        label: 'Use your own AI tool',
        detail: 'Let another AI tool on this computer change your apps.',
        action: 'Set up',
      },
      language: { label: 'Language' },
      updates: { label: 'Updates', detail: 'Look for a new version when Sovrium opens' },
    },
    ai: {
      local: (model: string): string => `${model}, on this computer`,
      localUnknown: 'An AI on this computer',
      ownKey: (provider: string): string => `Your ${provider} account`,
      none: 'Not chosen yet',
    },
    about: (version: string): string => `Sovrium ${version}`,
  },

  /** "Passwords and keys": names and whether each is set, never a value. */
  secrets: {
    title: 'Passwords and keys',
    intro:
      'The passwords and keys your app uses to reach other services. They stay on this computer and never go into the chat.',
    saved: 'Saved',
    notSet: 'Not set yet',
    value: 'Password or key',
    save: 'Save',
    replace: 'Replace',
    remove: 'Remove',
    close: 'Close',
    reading: 'Reading what your app uses…',
    empty: 'Your app does not use any password or key yet.',
  },
}

/** Every string leaf widened, so the French twin must match the shape and nothing else. */
type Widen<T> = T extends string
  ? string
  : T extends (...args: infer A) => string
    ? (...args: A) => string
    : { readonly [K in keyof T]: Widen<T[K]> }

/** The editor's copy, in either language. */
export type EditorCopy = Widen<typeof EN>
