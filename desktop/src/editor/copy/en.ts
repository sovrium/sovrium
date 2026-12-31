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
 * The rules every line obeys (DEC-1923, `voice-and-microcopy.md`):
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

  /** What is on its way but cannot be chosen yet says so the same way everywhere: Cloud AI. */
  availableSoon: 'Available soon',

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
    /** A going back under way: first what it would change is counted, then the app is put back. */
    goingBack: {
      asked: 'Checking what going back would change…',
      agreed: 'Putting your app back as it was…',
    },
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
    /** A new app's first next step, once its owner's account is made. */
    nextBring: 'This app has no records yet. Bring in your own data to start.',
    nextLook:
      'This app has no records yet. Look around on the right, then ask here for what you want changed.',
    /** After an import, when all of its records, or some, are on pages apart from the app's own. */
    nextRecordsAll:
      'Your records came across. They are kept apart from the pages this app came with.',
    nextRecordsSome: 'Some of your records are kept apart from the pages this app came with.',
    /** The paste guard's way to where a key belongs. */
    openSecrets: 'Open Passwords and keys',
    confirm: {
      /** A count of what is at stake, in the interface's language; null when it could not be counted. */
      count: (n: number | null): string =>
        n === null ? 'an unknown number' : new Intl.NumberFormat('en').format(n),
      title: {
        'data-loss': 'This removes something',
        'open-to-anyone': 'This opens your records to anyone',
        'remove-sample-data': 'Remove the sample data?',
        'send-outside': 'This sends information outside your app',
      },
      atStake: 'What is at stake',
      yes: {
        'data-loss': 'Remove it',
        'open-to-anyone': 'Open them to anyone',
        'remove-sample-data': 'Remove it',
        'send-outside': 'Let it send',
      },
      no: 'Keep things as they are',
      /** A send outside the app: its own No, and declining adds nothing, so nothing is kept. */
      sendOutside: {
        no: 'Not now',
        declined: 'It was not added, so nothing is sent. Ask again in the chat when you want it.',
      },
      /** Going back when no record is lost: the builder's own sentence, and its own No. */
      nothingLost: { no: 'Keep it as it is' },
      /**
       * Going back, asked from History: the app may lose something, or open or send something
       * again, and every other change after that one goes too, so no button names only the loss.
       */
      goingBack: {
        title: 'Before you go back',
        stays: 'What stays',
        yes: {
          restore: 'Go back',
          'data-loss': 'Go back anyway',
          'open-to-anyone': 'Go back and open them',
          'send-outside': 'Go back and let it send',
        },
        expired: 'This question has expired. To go back, press the button in History again.',
      },
      expired: 'This question has expired. Ask again in the chat if you still want it.',
      declined: 'Nothing was changed.',
      agreed: 'Going ahead.',
    },
    /** Under a question, when the person's answer could not be handed over. */
    answerNotSent: 'Your answer was not sent. Try again.',
    steps: 'Steps',
    stepState: { done: 'Done', doing: 'In progress', todo: 'To do' },
    change: {
      label: 'Changed',
      show: 'Show me',
      touchedData: 'This changed some of your records.',
    },
    stopped: {
      said: 'Stopped.',
      nothingChanged: 'Nothing was changed.',
      requestBack: 'Your request is back in the message box if you want to send it again.',
      /** When something was kept: the box stays empty, since a second send could make it twice. */
      askForMissing: 'If something is missing, ask only for that.',
      sayWhatToChange: 'Not what you wanted? Say what to change.',
    },
    errorTitle: 'Something went wrong',
    /** A going back refused: its sentence says why and what to do. */
    notGoneBack: 'Your app did not go back',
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
    intro: 'Every change to your app, newest first. You can go back to before any of them.',
    goBack: 'Go back to before this change',
    loading: 'Reading the history…',
    emptyTitle: 'No changes yet',
    emptyBody: 'Each change the AI makes is listed here, and you can go back to before it.',
    kind: {
      change: 'Change',
      restore: 'Went back',
      stopped: 'Stopped',
      'sample-removed': 'Sample data removed',
    },
    touchedData: 'Changed records',
  },

  welcome: {
    title: 'Make an app for your business',
    body: 'Choose how to start.',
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
        title: 'Pick an app to start from',
        /** Once enough apps have passed the ready-to-use bar for the door to say so. */
        readyTitle: 'Start from a ready-made app',
        readyBody: 'Pick an app made for the job, then shape it by asking.',
        body: 'Contacts, invoices, hiring, stock: pick an app made for the job, then shape it by asking.',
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
    listBody: 'Pick the app made for it, then shape it by asking.',
    /** From the ready-made apps to every app, and that screen's title. */
    seeAll: 'See all the apps',
    allApps: 'All the apps',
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
    showRecords: 'Show these records',
    progress: {
      reading: 'Reading your file…',
      bringing: 'Your records are coming across…',
      checking: 'Checking what came across…',
      done: 'Your records are here.',
      counts: (records: number, tables: number): string =>
        `${new Intl.NumberFormat('en').format(records)} ${records === 1 ? 'record' : 'records'} from ${new Intl.NumberFormat('en').format(tables)} ${tables === 1 ? 'table' : 'tables'} so far.`,
    },
    cancel: 'Cancel',
    /** The import's report, kept until the person opens the app. */
    doneTitle: 'Your import is finished',
    doneBody: 'Check what came across, then open your app.',
    openApp: 'Open my app',
    openingApp: 'Opening your app…',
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
    /** Said once, between the heading and the choices, and under the AI in Settings (DEC-1983). */
    recommendation: 'To build a whole app, your own key works best, then Sovrium Cloud AI.',
    back: 'Back',
    local: {
      title: 'On this computer',
      /** The local choice's second line, above its body; also the model step's line (DEC-1983). */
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
      updates: { label: 'Updates', detail: 'Look for a new version once a day' },
    },
    ai: {
      local: (model: string): string => `${model}, on this computer`,
      localUnknown: 'An AI on this computer',
      ownKey: (provider: string): string => `Your ${provider} account`,
      none: 'Not chosen yet',
    },
    about: (version: string): string => `Sovrium ${version}`,
  },

  /**
   * Sovrium's own update: the message in the window, and a check the person
   * asks for in Settings. No advisory number, no severity, no command. The
   * same words, for the tray and its dialogs, are in `words.rs`.
   */
  update: {
    title: 'A new version of Sovrium is ready.',
    securityTitle: 'An important Sovrium update is ready.',
    body: 'Your apps and data are kept.',
    securityBody: 'It fixes a security problem. Your apps and data are kept.',
    install: 'Update and restart',
    later: 'Later',
    cancel: 'Cancel',
    retry: 'Try again',
    downloading: 'Downloading the update…',
    waitingTitle: 'The update is ready to install.',
    waiting: 'Sovrium restarts once the change in progress is finished.',
    installingTitle: 'Installing the update…',
    installing: 'Sovrium closes and opens again by itself.',
    failedTitle: 'The update could not be installed.',
    failed: 'Nothing has changed, and you can keep working.',
    /** On the panel's rail, where the message has no room. */
    open: 'An update is ready',
    check: 'Check now',
    checking: 'Checking…',
    /** What is contacted, and what the two sites see (ADR-036 A6). */
    disclosure:
      'Sovrium asks sovrium.com and GitHub whether a new version is out. When there is one, or when you check yourself, it also reads the security notices Sovrium publishes on GitHub. Both see your internet address, as any site you visit does. Nothing about you or your apps is sent. With this off, neither is asked.',
    answers: {
      'offer-without-fix':
        'Not every security problem known in your version is fixed in the new one yet.',
      'up-to-date': 'You have the latest version.',
      'no-fix-yet':
        'You have the latest version. A security problem is known in it, and the fix is not ready yet.',
      'notices-unread':
        'No newer version is out, but the security notices could not be checked. Try again later.',
      'not-checked':
        'Sovrium could not check for a new version. Check your internet connection, then try again.',
    },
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
