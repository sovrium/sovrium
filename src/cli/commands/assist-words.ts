/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every sentence the builder writes itself, in the person's language: each
 * step while a call is made, each change card, what it says of a
 * refusal the person should hear of (the give-up is `assist-give-up-words.ts`). One
 * table per interface language, so the French can be read and reviewed in one
 * place; in French the person is "tu".
 *
 * A card is written from the operation's structured answer (what changed, the
 * page to open, whether the running app has it), never from its `summary`:
 * the summary is written for the model and carries instructions the person
 * must not read.
 */

import { PEOPLE_ALREADY_SIGN_IN } from '@/domain/models/app/edit-operation-sign-in-service'
import { rememberedCard } from './assist-remember-words'
import type { BuilderLocale } from './assist-provider'
import type { ChatToolCall } from '@/application/ports/services/ai-service'
import type { AssistWords } from '@/application/use-cases/ai/assist-turn-types'
import type { AppPart, OpenToAnyone, OperationDone } from '@/domain/models/api/config'

type Can = 'see' | 'add' | 'change' | 'delete'

/** The words of one interface language. */
interface Phrases {
  /** Said when a page was asked for to sign in, in an app where people already do. */
  readonly signInAlready: string
  readonly list: (words: readonly string[]) => string
  readonly can: Readonly<Record<Can, string>>
  readonly pattern: Readonly<Record<string, string>>
  readonly steps: {
    readonly addEntities: (names: string) => string
    readonly addField: (name: string, entity: string) => string
    readonly setAccess: (can: string, entity: string) => string
    readonly addPage: (pattern: string, entity: string) => string
    readonly rename: (from: string, to: string) => string
    readonly whereIs: (query: string) => string
    readonly addAutomation: string
    readonly addSummary: (entity: string) => string
    readonly other: string
  }
  readonly cards: {
    readonly entities: (names: string) => string
    readonly listPages: (paths: string, several: boolean) => string
    readonly field: (name: string, entity: string) => string
    readonly anyoneCan: (can: string, what: string) => string
    readonly signedInCan: (can: string, what: string) => string
    readonly rolesCan: (roles: string, can: string, what: string) => string
    readonly page: (name: string, path: string) => string
    readonly pageForSignedIn: string
    readonly signedInOpen: string
    readonly anyoneSignsUp: string
    readonly anyoneSeesThem: string
    readonly recordsStillSeen: string
    readonly renamed: (from: string, to: string) => string
    readonly automation: (name: string) => string
    readonly summary: (page: string, path: string) => string
    readonly other: (names: string) => string
    readonly signInOn: string
  }
  readonly seen: {
    readonly live: string
    readonly start: string
    readonly restart: string
    readonly reload: string
  }
}

/** A list in the language's words: "a, b and c". */
export const joined = (and: string) => (words: readonly string[]) =>
  words.length <= 1
    ? (words[0] ?? '')
    : `${words.slice(0, -1).join(', ')} ${and} ${words[words.length - 1] ?? ''}`

const PHRASES: Readonly<Record<BuilderLocale, Phrases>> = {
  en: {
    signInAlready: 'Sign-in is already on: people sign in on your app’s sign-in page.',
    list: joined('and'),
    can: { see: 'see', add: 'add', change: 'change', delete: 'delete' },
    pattern: { list: 'list', board: 'board', calendar: 'calendar', form: 'form' },
    steps: {
      addEntities: (names) => `Adding ${names}`,
      addField: (name, entity) => `Adding ${name} to ${entity}`,
      setAccess: (can, entity) => `Setting who can ${can} ${entity}`,
      addPage: (pattern, entity) => `Adding a ${pattern} page of ${entity}`,
      rename: (from, to) => `Renaming ${from} to ${to}`,
      whereIs: (query) => `Looking for ${query}`,
      addAutomation: 'Adding an automation',
      addSummary: (entity) => `Adding a summary of ${entity}`,
      other: 'Making a change',
    },
    cards: {
      entities: (names) => `Added ${names}.`,
      listPages: (paths, several) => `${several ? 'Their list pages' : 'Its list page'}: ${paths}.`,
      field: (name, entity) => `Added ${name} to ${entity}.`,
      anyoneCan: (can, what) => `Anyone, visitors included, can now ${can} ${what}.`,
      signedInCan: (can, what) => `Signed-in people can now ${can} ${what}.`,
      rolesCan: (roles, can, what) => `Only ${roles} can now ${can} ${what}.`,
      page: (name, path) => `Added the ${name} page, at ${path}.`,
      pageForSignedIn: 'Only signed-in people can open it.',
      signedInOpen: 'Signed-in people can open it.',
      anyoneSignsUp: 'Anyone can get in by themselves, and so open it.',
      anyoneSeesThem: 'Anyone can get in by themselves, so anyone can see and change them.',
      recordsStillSeen: 'The records it shows can still be seen by anyone, visitors included.',
      renamed: (from, to) => `${from} is now called ${to}.`,
      automation: (name) => `Added the automation ${name}.`,
      summary: (page, path) => `Added a summary to the ${page} page, at ${path}.`,
      other: (names) => `Changed ${names}.`,
      signInOn:
        'Sign-in is now on: email and password, and nobody signs up by themselves. Only accounts you make can sign in. If you have none yet, the app on the right asks you to make yours.',
    },
    seen: {
      live: 'It is already live in your app.',
      start: 'You will see it the next time the app starts.',
      restart: 'You will see it once the app is restarted.',
      reload: 'The app is reloading: you will see it in a moment.',
    },
  },
  fr: {
    signInAlready:
      'La connexion est déjà activée : on se connecte sur la page de connexion de ton app.',
    list: joined('et'),
    can: { see: 'voir', add: 'ajouter', change: 'modifier', delete: 'supprimer' },
    pattern: {
      list: 'en liste',
      board: 'en tableau',
      calendar: 'en calendrier',
      form: 'de formulaire',
    },
    steps: {
      addEntities: (names) => `Ajout de ${names}`,
      addField: (name, entity) => `Ajout du détail « ${name} » à ${entity}`,
      setAccess: (can, entity) => `Réglage de qui peut ${can} ${entity}`,
      addPage: (pattern, entity) =>
        pattern === ''
          ? `Ajout d’une page pour ${entity}`
          : `Ajout d’une page ${pattern} pour ${entity}`,
      rename: (from, to) => `Renommage de ${from} en ${to}`,
      whereIs: (query) => `Recherche de « ${query} »`,
      addAutomation: 'Ajout d’une automatisation',
      addSummary: (entity) => `Ajout d’un résumé de ${entity}`,
      other: 'Modification de ton app',
    },
    cards: {
      entities: (names) => `Ajouté à ton app : ${names}.`,
      listPages: (paths, several) =>
        `${several ? 'Leurs pages de liste' : 'Sa page de liste'} : ${paths}.`,
      field: (name, entity) => `Détail « ${name} » ajouté à ${entity}.`,
      anyoneCan: (can, what) => `Tout le monde, visiteurs compris, peut maintenant ${can} ${what}.`,
      signedInCan: (can, what) => `Les personnes connectées peuvent maintenant ${can} ${what}.`,
      rolesCan: (roles, can, what) => `Seuls les rôles ${roles} peuvent maintenant ${can} ${what}.`,
      page: (name, path) => `Page « ${name} » ajoutée, à l’adresse ${path}.`,
      pageForSignedIn: 'Seules les personnes connectées peuvent l’ouvrir.',
      signedInOpen: 'Les personnes connectées peuvent l’ouvrir.',
      anyoneSignsUp: 'N’importe qui peut entrer de lui-même, et donc l’ouvrir.',
      anyoneSeesThem:
        'N’importe qui peut entrer de lui-même, donc tout le monde peut les voir et les modifier.',
      recordsStillSeen: 'Ce qu’elle montre reste visible par tout le monde, visiteurs compris.',
      renamed: (from, to) => `${from} s’appelle maintenant ${to}.`,
      automation: (name) => `Automatisation « ${name} » ajoutée.`,
      summary: (page, path) => `Résumé ajouté sur la page « ${page} », à l’adresse ${path}.`,
      other: (names) => `Modifié : ${names}.`,
      signInOn:
        'La connexion est maintenant activée : e-mail et mot de passe, et personne ne peut s’inscrire de lui-même. Seuls les comptes que tu crées peuvent se connecter. Si tu n’en as pas encore, l’app à droite te demande de créer le tien.',
    },
    seen: {
      live: 'C’est déjà visible dans ton app.',
      start: 'Tu le verras au prochain démarrage de l’app.',
      restart: 'Tu le verras une fois l’app redémarrée.',
      reload: 'L’app se recharge : tu le verras dans un instant.',
    },
  },
}

/** The operation a served tool stands for: `sovrium_add_field` → `add_field`. */
const operationOf = (call: ChatToolCall): string => call.name.replace(/^sovrium_/, '')

const textArg = (call: ChatToolCall, key: string): string => {
  const value = call.arguments[key]
  return typeof value === 'string' ? value : ''
}

const canOf = (call: ChatToolCall): Can => {
  const can = textArg(call, 'can')
  return can === 'add' || can === 'change' || can === 'delete' ? can : 'see'
}

/** The names an `add_entities` call sends, in order. */
const entityNames = (call: ChatToolCall): readonly string[] => {
  const { entities } = call.arguments
  const listed = Array.isArray(entities) ? entities : [call.arguments]
  return listed.flatMap((entity: unknown) =>
    typeof entity === 'object' &&
    entity !== null &&
    typeof (entity as { name?: unknown }).name === 'string'
      ? [(entity as { name: string }).name]
      : []
  )
}

/** A step: the names it needs, its sentence once they are there, those already in the app. */
type StepOf = (
  phrases: Phrases,
  call: ChatToolCall
) => readonly [readonly string[], () => string, (readonly string[])?]

const STEPS: Readonly<Record<string, StepOf>> = {
  add_entities: (phrases, call) => {
    const names = entityNames(call)
    return [names.length === 0 ? [''] : names, () => phrases.steps.addEntities(phrases.list(names))]
  },
  add_field: (phrases, call) => {
    const [name, entity] = [textArg(call, 'name'), textArg(call, 'entity')]
    return [[name, entity], () => phrases.steps.addField(name, entity), [entity]]
  },
  set_access: (phrases, call) => {
    const entity = textArg(call, 'entity')
    return [[entity], () => phrases.steps.setAccess(phrases.can[canOf(call)], entity), [entity]]
  },
  add_page: (phrases, call) => {
    const pattern = phrases.pattern[textArg(call, 'pattern')] ?? ''
    const entity = textArg(call, 'entity')
    return [[pattern, entity], () => phrases.steps.addPage(pattern, entity), [entity]]
  },
  rename_label: (phrases, call) => {
    const [from, to] = [textArg(call, 'from'), textArg(call, 'to')]
    return [[from, to], () => phrases.steps.rename(from, to), [from]]
  },
  where_is: (phrases, call) => {
    const query = textArg(call, 'query')
    return [[query], () => phrases.steps.whereIs(query)]
  },
  add_automation: (phrases) => [[], () => phrases.steps.addAutomation],
  add_summary: (phrases, call) => {
    const entity = textArg(call, 'entity')
    return [[entity], () => phrases.steps.addSummary(entity), [entity]]
  },
}

/** Whether the app has a kind of thing, or a name, called `name`. */
export type KnowsName = (name: string) => boolean

/**
 * The step shown while `call` is made: never a sentence with a hole, nor one
 * naming what the app does not have; else the general step.
 */
const stepOf = (phrases: Phrases, call: ChatToolCall, knows: KnowsName): string => {
  const step = STEPS[operationOf(call)]
  if (step === undefined) return phrases.steps.other
  const [slots, text, existing = []] = step(phrases, call)
  const whole = slots.every((slot) => slot.trim() !== '') && existing.every(knows)
  return whole ? text() : phrases.steps.other
}

const ofKind = (changed: readonly AppPart[], kind: AppPart['kind']): readonly AppPart[] =>
  changed.filter((part) => part.kind === kind)

/** "Salary in Employees", or "Employees". */
const accessTarget = (part: AppPart): string =>
  part.entity === undefined ? part.name : `${part.name} (${part.entity})`

/** Who a `set_access` call names, in a card's words. */
const ruleWords = (phrases: Phrases, call: ChatToolCall, what: string): string => {
  const can = phrases.can[canOf(call)]
  const who = textArg(call, 'who')
  const { roles } = call.arguments
  if (who === 'anyone') return phrases.cards.anyoneCan(can, what)
  if (who === 'signed-in') return phrases.cards.signedInCan(can, what)
  const named = Array.isArray(roles) ? roles.filter((role) => typeof role === 'string') : []
  return phrases.cards.rolesCan(phrases.list(named), can, what)
}

/**
 * What one operation changed, in the person's words; empty when its parts say
 * nothing. `open` is what anyone can still do with a page for signed-in people.
 */
type CardOf = (
  phrases: Phrases,
  call: ChatToolCall,
  changed: readonly AppPart[],
  open: readonly OpenToAnyone[]
) => string

const firstName = (changed: readonly AppPart[], kind: AppPart['kind']): AppPart | undefined =>
  ofKind(changed, kind)[0]

const entitiesCard: CardOf = (phrases, _call, changed, open) => {
  const paths = ofKind(changed, 'page').flatMap((part) =>
    part.showMe === undefined ? [] : [part.showMe]
  )
  const added = phrases.cards.entities(
    phrases.list(ofKind(changed, 'entity').map((part) => part.name))
  )
  const listed =
    paths.length === 0
      ? added
      : `${added} ${phrases.cards.listPages(phrases.list(paths), paths.length > 1)}`
  return open.includes('sign-up') ? `${listed} ${phrases.cards.anyoneSeesThem}` : listed
}

/** Who opens a page for signed-in people, and what anyone can still do with it. */
const signedInWords = (phrases: Phrases, open: readonly OpenToAnyone[]): string =>
  open.length === 0
    ? phrases.cards.pageForSignedIn
    : [
        phrases.cards.signedInOpen,
        ...(open.includes('sign-up') ? [phrases.cards.anyoneSignsUp] : []),
        ...(open.includes('records') ? [phrases.cards.recordsStillSeen] : []),
      ].join(' ')

const pageCard: CardOf = (phrases, call, changed, open) => {
  const page = firstName(changed, 'page')
  if (page === undefined) return ''
  const opened = ofKind(changed, 'access')
    .map((part) => phrases.cards.anyoneCan(phrases.can.see, part.name))
    .join(' ')
  const who = textArg(call, 'who') === 'anyone' ? opened : signedInWords(phrases, open)
  return `${phrases.cards.page(page.name, page.showMe ?? '/')} ${who}`.trim()
}

const CARDS: Readonly<Record<string, CardOf>> = {
  add_entities: entitiesCard,
  add_field: (phrases, _call, changed) => {
    const field = firstName(changed, 'field')
    return field === undefined ? '' : phrases.cards.field(field.name, field.entity ?? '')
  },
  set_access: (phrases, call, changed) =>
    ofKind(changed, 'access')
      .map((part) => ruleWords(phrases, call, accessTarget(part)))
      .join(' '),
  add_page: pageCard,
  rename_label: (phrases, call, changed) => {
    const label = firstName(changed, 'label')
    return label === undefined ? '' : phrases.cards.renamed(textArg(call, 'from'), label.name)
  },
  add_automation: (phrases, _call, changed) => {
    const automation = firstName(changed, 'automation')
    return automation === undefined ? '' : phrases.cards.automation(automation.name)
  },
  add_summary: (phrases, _call, changed) => {
    const page = firstName(changed, 'page')
    return page === undefined ? '' : phrases.cards.summary(page.name, page.showMe ?? '/')
  },
}

/** What changed, in the person's words, from the operation's parts. */
const changedWords: CardOf = (phrases, call, changed, open) =>
  CARDS[operationOf(call)]?.(phrases, call, changed, open) ?? ''

/** When the person sees the change. */
const seenWords = (phrases: Phrases, result: OperationDone): string =>
  result.live ? phrases.seen.live : phrases.seen[result.waitsFor ?? 'start']

/**
 * The builder's words in `locale`; `knows` says what the app has, so a step
 * names nothing else. A write that turned sign-in on lists the `sign-in` part
 * first: its card opens on that, then says what else changed.
 */
export const builderWords = (locale: BuilderLocale, knows: KnowsName = () => true): AssistWords => {
  const phrases = PHRASES[locale]
  return {
    step: (call) => stepOf(phrases, call, knows),
    // A page asked for to sign in, in an app where people already do, found or
    // refused for naming no kind of thing: the person hears of it.
    unchanged: (call, result) =>
      operationOf(call) === 'add_page' && result.summary.startsWith(PEOPLE_ALREADY_SIGN_IN)
        ? phrases.signInAlready
        : undefined,
    change: (call, result) => {
      const remembered = rememberedCard(locale, call)
      if (remembered !== undefined) return remembered
      const signsIn = result.changed.some((part) => part.kind === 'sign-in')
      const others = result.changed.filter((part) => part.kind !== 'sign-in')
      const what = changedWords(phrases, call, others, result.openToAnyone ?? [])
      const named =
        what === '' && others.length > 0
          ? phrases.cards.other(phrases.list(others.map((part) => part.name)))
          : what
      const parts = [signsIn ? phrases.cards.signInOn : '', named, seenWords(phrases, result)]
      return parts.filter((part) => part !== '').join(' ')
    },
  }
}
