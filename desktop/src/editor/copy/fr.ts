/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { EditorCopy } from './en'

/**
 * The editor's words in French, at key parity with `en.ts` (same order). The
 * voice is `tu`, close and plain; `on` for warmth, never `nous` or `je` (the
 * assistant's own words are the builder's, never written here).
 */
/** Les gigaoctets en unités françaises : une décimale pour la taille d’un téléchargement. */
const gigaoctets = (n: number, decimal: boolean): string =>
  new Intl.NumberFormat('fr', {
    style: 'unit',
    unit: 'gigabyte',
    minimumFractionDigits: decimal ? 1 : 0,
    maximumFractionDigits: 1,
  }).format(n)

export const FR: EditorCopy = {
  language: { en: 'English', fr: 'Français' },

  notAvailableYet: 'Pas encore disponible',

  panel: {
    label: 'Éditeur',
    tabs: { chat: 'Discussion', context: 'Contexte', history: 'Historique' },
    hide: 'Masquer le panneau',
    show: 'Afficher le panneau',
    settings: 'Réglages',
    appMenu: 'Tes apps',
    dismiss: 'Fermer',
  },

  appsMenu: {
    heading: 'Tes apps',
    thisWindow: 'Cette fenêtre',
    otherWindow: 'Ouverte dans une autre fenêtre',
    newApp: 'Nouvelle app…',
    openApp: 'Ouvrir une app que j’ai déjà…',
    rename: 'Renommer cette app…',
  },

  chat: {
    emptyTitle: 'Que veux-tu changer ?',
    emptyBody:
      'Décris-le avec tes mots, par exemple « Ajoute une date d’échéance aux factures ». Tu vois chaque changement au moment où il se fait, et tu peux revenir en arrière depuis l’Historique.',
    placeholder: 'Décris un changement pour ton app',
    send: 'Envoyer',
    stop: 'Arrêter',
    message: 'Ta demande',
    you: 'Toi',
    working: 'L’IA travaille',
    runtimeStarting: 'Ton IA démarre sur cet ordinateur. Renvoie ton message dans un instant.',
    questionChoices: 'Réponses probables',
    pasteGuard:
      'Ceci ressemble à une clé ou un mot de passe : on ne l’a pas envoyé. Range-le dans Mots de passe et clés : il reste sur cet ordinateur.',
    signInRefused: 'Connecte-toi pour ouvrir ton app ici.',
    signInRetry: 'Réessayer',
    accountWhy: 'Ton app garde ses données privées : crée ton compte à droite pour l’ouvrir.',
    openSecrets: 'Ouvrir Mots de passe et clés',
    confirm: {
      count: (n: number | null): string =>
        n === null ? 'un nombre inconnu' : new Intl.NumberFormat('fr').format(n),
      title: {
        'data-loss': 'Ceci supprime quelque chose',
        'open-to-anyone': 'Ceci ouvre tes fiches à tout le monde',
        restore: 'Revenir à une version précédente ?',
        'remove-sample-data': 'Retirer les données d’exemple ?',
        'send-outside': 'Ceci envoie des informations hors de ton app',
      },
      atStake: 'Ce qui est en jeu',
      yes: {
        'data-loss': 'Supprimer',
        'open-to-anyone': 'Les ouvrir à tout le monde',
        restore: 'Revenir',
        'remove-sample-data': 'Retirer',
        'send-outside': 'Autoriser l’envoi',
      },
      no: 'Ne rien changer',
      sendOutside: {
        no: 'Pas maintenant',
        declined:
          'Elle n’a pas été ajoutée, donc rien n’est envoyé. Redemande-la dans le chat quand tu veux.',
      },
      nothingLost: {
        text: 'Revenir à ton app telle qu’elle était avant ce changement ? Rien de ce que tu as ajouté depuis ne sera perdu.',
        no: 'Garder tel quel',
      },
      expired: 'Cette question a expiré. Redemande dans la discussion si tu le veux toujours.',
      declined: 'Rien n’a été changé.',
      agreed: 'C’est parti.',
    },
    steps: 'Étapes',
    stepState: { done: 'Fait', doing: 'En cours', todo: 'À faire' },
    change: {
      label: 'Changé',
      undone: 'Annulé',
      show: 'Me montrer',
      undo: 'Annuler',
      goBackBefore: 'Revenir à avant ce changement',
      fromHistory: 'Pour l’annuler, reviens en arrière depuis l’Historique.',
      touchedData: 'Ceci a modifié certaines de tes fiches.',
    },
    stopped: {
      said: 'Arrêté.',
      nothingChanged: 'Rien n’a changé.',
      requestBack: 'Ta demande est revenue dans la zone de message si tu veux la renvoyer.',
      goBack: 'Annuler ce qui a été gardé',
      goBackBefore: 'Revenir à avant cette demande',
    },
    errorTitle: 'Quelque chose n’a pas marché',
  },

  context: {
    intro:
      'Les mots et les règles que ton app a appris. Pour en changer un, demande-le dans la discussion.',
    words: 'Mots',
    rules: 'Règles',
    learned: 'Appris',
    loading: 'Lecture de ce que ton app a appris…',
    emptyTitle: 'Rien d’appris pour l’instant',
    emptyBody:
      'Quand tu expliques un mot ou une règle de ton métier dans la discussion, il est gardé ici.',
  },

  history: {
    intro:
      'Chaque changement de ton app, du plus récent au plus ancien. Tu peux revenir à n’importe quel point de retour.',
    goBack: 'Revenir ici',
    loading: 'Lecture de l’historique…',
    emptyTitle: 'Aucun changement pour l’instant',
    emptyBody: 'Chaque changement fait par l’IA est listé ici, et tu peux y revenir.',
    kind: {
      change: 'Changement',
      checkpoint: 'Point de retour',
      restore: 'Retour en arrière',
      stopped: 'Arrêté',
      'sample-removed': 'Données d’exemple retirées',
    },
    touchedData: 'Fiches modifiées',
  },

  welcome: {
    title: 'Crée une app pour ton activité',
    body: 'Choisis comment commencer. Tu pourras tout changer ensuite en le demandant.',
    languageLabel: 'Langue',
    aiInUse: (ai: string): string => `L’IA qui construit avec toi : ${ai}.`,
    changeAi: 'Tu peux la changer dans Réglages.',
    making: 'Création de ton app…',
    back: 'Retour',
    doors: {
      tool: {
        title: 'Quitter un outil que tu utilises',
        body: 'Récupère tes fiches depuis un outil que tu utilises aujourd’hui. Tu vois ce qui est venu et ce qui n’est pas venu.',
      },
      template: {
        title: 'Partir d’une app prête',
        body: 'Choisis une app faite pour un type d’activité, puis adapte-la en le demandant.',
      },
      describe: {
        title: 'Décrire ton activité',
        body: 'Dis avec tes mots ce dont tu as besoin. L’IA la construit avec toi.',
      },
    },
  },

  start: {
    readyQuestion: 'Pour quoi en as-tu besoin ?',
    needs: {
      sell: 'Vendre',
      hire: 'Recruter',
      plan: 'Organiser le travail',
      'collect-answers': 'Recueillir des réponses',
      'keep-track': 'Garder une trace',
      automate: 'Automatiser',
      publish: 'Publier',
    },
    toolQuestion: 'Quel outil utilises-tu aujourd’hui ?',
    exportFile: 'Utilise un fichier exporté',
    fileChosen: 'Fichier choisi.',
    connect: 'Me connecter plutôt',
    token: 'Clé d’accès',
    tokenHint: 'Utilisée une seule fois pour récupérer tes données, puis oubliée.',
    sourceId: 'L’identifiant de ce qu’il faut récupérer',
    sourceIdHint: 'Tu le trouves dans l’adresse de ce que tu utilises aujourd’hui.',
    bring: 'Récupérer mes données',
    progress: {
      reading: 'Lecture de ton fichier…',
      bringing: 'Tes fiches arrivent…',
      checking: 'Vérification de ce qui est arrivé…',
      done: 'Tes fiches sont là.',
      counts: (records: number, tables: number): string =>
        `${new Intl.NumberFormat('fr').format(records)} ${records > 1 ? 'fiches' : 'fiche'} de ${new Intl.NumberFormat('fr').format(tables)} ${tables > 1 ? 'tables' : 'table'} pour l’instant.`,
    },
    cancel: 'Annuler',
    cameAcross: 'Ce qui est arrivé',
    left: 'Ce qui est resté, et pourquoi',
    count: (n: number): string => new Intl.NumberFormat('fr').format(n),
  },

  link: {
    fetchingTitle: 'Vérification de cette app avant que tu décides…',
    fetchingBody: (host: string): string =>
      `Téléchargement depuis ${host} et vérification de tout ce qu’elle contient. Rien n’est créé, et rien ne s’exécute, tant que tu n’as pas dit oui.`,
    readyTitle: 'Ouvrir cette app ?',
    from: (host: string, linkHost: string | null): string =>
      linkHost === null ? `Depuis ${host}` : `Depuis ${host} (via ${linkHost})`,
    verifiedBadge: 'Faite par Sovrium',
    verifiedNote:
      'Signée par Sovrium et inchangée depuis. Cela dit qui l’a faite, pas ce qu’elle fait.',
    unverifiedBadge: 'Expéditeur non confirmé',
    unverifiedNote:
      'Sovrium ne peut pas confirmer qui a fait cette app : n’importe qui a pu la faire ou la modifier. Chaque fichier a été vérifié, et rien ne s’est exécuté. Dis oui seulement si tu fais confiance à la personne qui t’a envoyé le lien.',
    sampleData: 'Elle arrive avec des fiches d’exemple.',
    code: 'Cette app exécute son propre code :',
    codeStep: (automation: string, step: string): string => `${automation}, étape ${step}`,
    yes: 'Créer cette app',
    notNow: 'Pas maintenant',
    making: 'Création de ton app…',
    refusedTitle: 'Sovrium n’a pas ouvert cette app',
    refusedBody: (host: string): string =>
      `Ce qui venait de ${host} n’a pas passé une vérification : rien n’a été créé et rien ne s’est exécuté. Si tu t’attendais à ce que ça marche, envoie cette raison à la personne qui t’a donné le lien :`,
    close: 'Fermer',
  },

  aiChoice: {
    title: 'Choisis l’IA qui construit avec toi',
    body: 'C’est la même pour toutes tes apps. Tu pourras la changer plus tard dans Réglages.',
    recommendation:
      'Pour construire toute une app, ta propre clé marche le mieux, puis l’IA Sovrium Cloud.',
    back: 'Retour',
    local: {
      title: 'Sur cet ordinateur',
      label: 'Privé et sûr, idéal pour les petits changements',
      body: 'Les mots de ton activité restent sur cet ordinateur. Utilise Ollama, installé avec toi.',
      ownBody: 'Les mots de ton activité restent sur cet ordinateur. Sovrium l’installe pour toi.',
      notHere: 'Une IA sur cet ordinateur n’est pas encore disponible sur Windows.',
    },
    ownKey: {
      title: 'Avec mon propre compte',
      body: 'Utilise un compte d’IA que tu as déjà. Ce que tu écris, les messages précédents de cette conversation et les noms de ton app (ses listes, leurs détails et ses pages) vont chez ce fournisseur.',
    },
    cloud: {
      title: 'IA Sovrium Cloud',
      body: 'Sans installation et sans clé. Elle arrive avec Sovrium Cloud.',
      waitlist: 'Rejoindre la liste d’attente',
    },
  },

  ownKey: {
    title: 'Ton propre compte d’IA',
    body: 'Choisis le service où tu as un compte et saisis sa clé. Sovrium garde la clé sur cet ordinateur.',
    service: 'Service',
    otherService: 'Un autre service',
    baseUrl: 'Son adresse',
    baseUrlHint: 'L’adresse que le service t’a donnée, qui commence par https://',
    model: 'Le nom de son modèle',
    modelHint: 'Tel que le service le nomme.',
    key: 'Clé',
    keyHint: 'Tu la trouves dans ton compte, sur le site du service.',
    save: 'Enregistrer et continuer',
    saving: 'Enregistrement…',
    back: 'Retour',
  },

  localModel: {
    percent: (n: number): string =>
      new Intl.NumberFormat('fr', { style: 'percent', maximumFractionDigits: 0 }).format(n / 100),
    starting: 'Ton IA se prépare…',
    waitingTitle: 'Ollama n’est pas encore sur cet ordinateur',
    waitingBody:
      'Télécharge Ollama et installe-le. Sovrium le remarque dès qu’il est là, et le téléchargement démarre.',
    getOllama: 'Télécharger Ollama',
    downloading: (percent: string): string => `Ton IA se prépare… ${percent}`,
    verifying: 'Vérification de ton IA…',
    ready: 'Ton IA est prête.',
    failed: 'Le téléchargement s’est arrêté. Il reprendra là où il en était.',
    retry: 'Réessayer',
    stop: 'Arrêter le téléchargement',
    stopped: (percent: string): string => `Téléchargement arrêté à ${percent}.`,
    resuming: 'Reprise du téléchargement là où il en était.',
    meanwhile: 'Ton app se fait en attendant. Tu pourras écrire à l’IA dès qu’elle sera prête.',
    runtimeStarting: 'Ton IA démarre sur cet ordinateur…',
    runtimeNotStarted:
      'Ton IA n’a pas démarré sur cet ordinateur. Réessaie, ou choisis une autre IA dans les Réglages.',
    runtimeStopped:
      'Ton IA s’est arrêtée sur cet ordinateur. Réessaie, ou choisis une autre IA dans les Réglages.',
    notHere:
      'Une IA sur cet ordinateur n’est pas encore disponible sur Windows. Choisis une autre IA dans les Réglages.',
  },

  modelStep: {
    title: 'Une IA sur cet ordinateur',
    body: 'Sovrium installe Ollama et un modèle pour toi. Rien n’est téléchargé tant que tu ne l’as pas choisi.',
    ownBody:
      'Sovrium télécharge un modèle pour toi. Il tourne sur cet ordinateur, sans rien d’autre à installer. Rien n’est téléchargé tant que tu ne l’as pas choisi.',
    toDownload: (bytes: number): string => `${gigaoctets(bytes / 1e9, true)} à télécharger`,
    alreadyHere: 'Déjà sur cet ordinateur',
    noRoom: (freeGb: number, bytes: number): string =>
      `Cet ordinateur a ${gigaoctets(freeGb, false)} de libre. Il en faut ${gigaoctets(bytes / 1e9, true)}.`,
    useModel: 'Utiliser ce modèle',
    measuredScore: (tasks: number, total: number, safety: number, safetyTotal: number): string =>
      `Score mesuré : ${String(tasks)} tâches sur ${String(total)} réussies, ${String(safety)} contrôles de sécurité sur ${String(safetyTotal)} réussis.`,
    ollamaHere: 'Ollama est déjà sur cet ordinateur.',
    useOllama: 'Utiliser Ollama à la place',
    memory: (gb: number): string => `Cet ordinateur a ${gb} Go de mémoire.`,
    proposed: 'Proposé pour cet ordinateur',
    alternative: 'Un autre choix',
    works: 'Fonctionne bien ici',
    mayStruggle: 'Peut avoir du mal ici',
    licence: (name: string): string => `Licence : ${name}`,
    choose: 'Télécharger et installer',
    tooSmallTitle: 'Cet ordinateur est trop petit pour une IA à lui',
    tooSmallBody:
      'Une IA sur cet ordinateur demande au moins 16 Go de mémoire. Utilise plutôt un compte d’IA que tu as déjà.',
    notHereTitle: 'Une IA sur cet ordinateur n’est pas encore disponible sur Windows',
    notHereBody: 'Utilise plutôt un compte d’IA que tu as déjà.',
    useOwnKey: 'Utiliser mon propre compte',
    back: 'Retour',
  },

  settings: {
    title: 'Réglages',
    back: 'Retour à la discussion',
    rename: {
      label: 'Le nom de l’app',
      hint: 'Le nom que toi et les personnes qui utilisent l’app lisez. Tu peux revenir à l’ancien dans l’Historique.',
      save: 'Enregistrer',
      saving: 'Enregistrement…',
      cancel: 'Annuler',
    },
    sovriumPart: 'Sovrium, pour toutes tes apps',
    rows: {
      name: {
        label: 'Nom',
        action: 'Renommer',
      },
      putOnline: {
        label: 'Mettre en ligne',
        detail: 'Rejoindre la liste d’attente sur cloud.sovrium.com',
        action: 'Ouvrir',
      },
      hostYourself: {
        label: 'L’héberger toi-même',
        detail: 'Lis le guide pour faire tourner ton app sur ton propre serveur.',
        action: 'Ouvrir le guide',
      },
      secrets: {
        label: 'Mots de passe et clés',
        detail: 'Ce que ton app utilise pour joindre d’autres services.',
        action: 'Ouvrir',
      },
      folder: {
        label: 'Le dossier de l’app',
        detail: 'Là où ton app et ses données sont gardées sur cet ordinateur.',
        action: 'Afficher',
      },
      ai: { label: 'IA', action: 'Changer' },
      ownTool: {
        label: 'Utiliser ton propre outil d’IA',
        detail: 'Laisse un autre outil d’IA de cet ordinateur modifier tes apps.',
        action: 'Configurer',
      },
      language: { label: 'Langue' },
      updates: {
        label: 'Mises à jour',
        detail: 'Chercher une nouvelle version à l’ouverture de Sovrium',
      },
    },
    ai: {
      local: (model: string): string => `${model}, sur cet ordinateur`,
      localUnknown: 'Une IA sur cet ordinateur',
      ownKey: (provider: string): string => `Ton compte ${provider}`,
      none: 'Pas encore choisie',
    },
    about: (version: string): string => `Sovrium ${version}`,
  },

  secrets: {
    title: 'Mots de passe et clés',
    intro:
      'Les mots de passe et clés que ton app utilise pour joindre d’autres services. Ils restent sur cet ordinateur et ne passent jamais par la discussion.',
    saved: 'Enregistré',
    notSet: 'Pas encore renseigné',
    value: 'Mot de passe ou clé',
    save: 'Enregistrer',
    replace: 'Remplacer',
    remove: 'Retirer',
    close: 'Fermer',
    reading: 'Lecture de ce que ton app utilise…',
    empty: 'Ton app n’utilise encore aucun mot de passe ni aucune clé.',
  },
}
