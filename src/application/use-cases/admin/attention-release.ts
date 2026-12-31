/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The engine's own releases among the things that need an operator: a security
 * alert when a published advisory covers the running version, else the newer
 * release when there is one. Never both, since one upgrade answers both.
 *
 * Read from what the release checks left in memory: this block asks
 * nothing, so it cannot fail and cannot hang. Its five keys come together or
 * not at all. A check that could not answer is the word `unknown` and nothing
 * more: there is nothing for the operator to do about it, and an instance with
 * no road to the internet is not degraded. A check that fails after an alert or
 * an update was found leaves the item, whose sentence says so.
 */

import { Effect } from 'effect'
import { EngineReleases } from '@/application/ports/services/engine-releases'
import { wholeAppIsWithheld } from '@/application/use-cases/admin/whole-app-read'
import {
  gravestFirst,
  upgradeHelps,
  type ReleaseStatus,
} from '@/domain/kernel/identity/release-status'
import { DETAIL_SEPARATOR } from './attention-cells'
import type { ConsoleLanguage } from './operator-language'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { ReleaseFinding } from '@/domain/kernel/identity/release-finding'
import type { AdminAttentionResponse } from '@/domain/models/api/admin/overview/attention'

/** The five release keys of the attention report. */
export type ReleaseAttention = Required<
  Pick<
    AdminAttentionResponse,
    | 'securityAlerts'
    | 'securityAlertsDetail'
    | 'updateAvailable'
    | 'updateAvailableDetail'
    | 'releaseStatus'
  >
>

/** How many advisories a sentence names before it counts the rest. */
const NAMED_ADVISORIES = 3

/** An advisory as a sentence names it. */
interface NamedAdvisory {
  readonly id: string
  readonly severity: string
  /** The release that fixes it; null or undefined while none does. */
  readonly fixedIn: string | null | undefined
}

/** The words of the release sentences, in one console language. */
interface ReleaseWords {
  readonly severity: (word: string) => string
  readonly fixedIn: (version: string) => string
  readonly unfixed: string
  readonly more: (count: number) => string
  readonly outdated: (latest: string, current: string) => string
  readonly advisoriesUnread: string
  readonly lastCheckFailed: string
  readonly toUpgrade: (command: string) => string
  readonly affected: (current: string, advisories: string) => string
  readonly upgradeNow: (command: string) => string
}

/** GitHub's severity words in French; another word is printed as it was published. */
const FRENCH_SEVERITIES: ReadonlyMap<string, string> = new Map([
  ['critical', 'critique'],
  ['high', 'élevée'],
  ['medium', 'moyenne'],
  ['moderate', 'modérée'],
  ['low', 'faible'],
])

const WORDS: Readonly<Record<ConsoleLanguage, ReleaseWords>> = {
  en: {
    severity: (word) => word,
    fixedIn: (version) => `fixed in v${version}`,
    unfixed: 'no fixed release yet',
    more: (count) => `and ${count} more`,
    outdated: (latest, current) => `Sovrium v${latest} is out, you run v${current}.`,
    advisoriesUnread: 'Security advisories could not be checked.',
    lastCheckFailed: 'The last check failed, so this comes from an earlier one.',
    toUpgrade: (command) => `To upgrade: ${command}`,
    affected: (current, advisories) => `Sovrium v${current} is affected: ${advisories}.`,
    upgradeNow: (command) => `Upgrade now: ${command}`,
  },
  fr: {
    severity: (word) => FRENCH_SEVERITIES.get(word.toLowerCase()) ?? word,
    fixedIn: (version) => `corrigée dans la version ${version}`,
    unfixed: 'pas encore de version corrigée',
    more: (count) => `et ${count} ${count === 1 ? 'autre' : 'autres'}`,
    outdated: (latest, current) =>
      `La version ${latest} de Sovrium est sortie, tu utilises la ${current}.`,
    advisoriesUnread: 'Les alertes de sécurité n’ont pas pu être vérifiées.',
    lastCheckFailed:
      'La dernière vérification a échoué : ceci vient d’une vérification précédente.',
    toUpgrade: (command) => `Pour mettre à jour : ${command}`,
    affected: (current, advisories) => `Sovrium v${current} est touché : ${advisories}.`,
    upgradeNow: (command) => `Mets à jour maintenant : ${command}`,
  },
}

/**
 * The advisories by identifier, severity and fixed release, gravest first and
 * three at most, then how many more there are.
 */
export const nameAdvisories = (
  advisories: readonly NamedAdvisory[],
  language: ConsoleLanguage
): string => {
  const words = WORDS[language]
  const named = gravestFirst(advisories)
    .slice(0, NAMED_ADVISORIES)
    .map(({ id, severity, fixedIn }) => {
      const fix = fixedIn === undefined || fixedIn === null ? words.unfixed : words.fixedIn(fixedIn)
      return `${id} (${words.severity(severity)}), ${fix}`
    })
    .join(DETAIL_SEPARATOR)
  const rest = advisories.length - NAMED_ADVISORIES
  return rest > 0 ? `${named} ${words.more(rest)}` : named
}

/** The words a release sentence is built from, so the email says what the console says. */
export const releaseWords = (language: ConsoleLanguage): ReleaseWords => WORDS[language]

type StatusAt<L extends ReleaseStatus['level']> = Extract<ReleaseStatus, { readonly level: L }>

/** The parts of a detail that apply, as one paragraph. */
const paragraph = (...sentences: ReadonlyArray<string | false>): string =>
  sentences.filter((sentence) => sentence !== false).join(' ')

const updateSentence = (
  status: StatusAt<'update-available'>,
  checkFailed: boolean,
  upgradeCommand: string,
  words: ReleaseWords
): string =>
  paragraph(
    words.outdated(status.latest, status.current),
    status.advisoriesUnread !== undefined && words.advisoriesUnread,
    checkFailed && words.lastCheckFailed,
    words.toUpgrade(upgradeCommand)
  )

/** What is affected and by what, and the command only when upgrading helps. */
const securitySentence = (
  status: StatusAt<'security-update'>,
  checkFailed: boolean,
  upgradeCommand: string,
  language: ConsoleLanguage
): string => {
  const words = WORDS[language]
  return paragraph(
    words.affected(status.current, nameAdvisories(status.advisories, language)),
    checkFailed && words.lastCheckFailed,
    upgradeHelps(status) && words.upgradeNow(upgradeCommand)
  )
}

/** The five keys for one finding, its sentences in the reader's language. PURE. */
export const releaseAttentionOf = (
  { status, checkFailedAt }: ReleaseFinding,
  upgradeCommand: string,
  language: ConsoleLanguage
): ReleaseAttention => {
  const checkFailed = checkFailedAt !== undefined
  return {
    releaseStatus: status.level,
    securityAlerts: status.level === 'security-update' ? status.advisories.length : 0,
    securityAlertsDetail:
      status.level === 'security-update'
        ? securitySentence(status, checkFailed, upgradeCommand, language)
        : '',
    updateAvailable: status.level === 'update-available' ? 1 : 0,
    updateAvailableDetail:
      status.level === 'update-available'
        ? updateSentence(status, checkFailed, upgradeCommand, WORDS[language])
        : '',
  }
}

/**
 * The five keys, or `undefined` when no release check has answered here. A key
 * naming one organisation is answered as if none had: a newer release waits for
 * the operator, never for that organisation.
 */
export const releaseAttention = (
  language: ConsoleLanguage
): Effect.Effect<ReleaseAttention | undefined, never, EngineReleases | OrganizationBoundary> =>
  Effect.gen(function* () {
    if (yield* wholeAppIsWithheld) return undefined
    const { lastFinding, upgradeCommand } = yield* EngineReleases
    const finding = yield* lastFinding
    return finding === undefined ? undefined : releaseAttentionOf(finding, upgradeCommand, language)
  }).pipe(Effect.withSpan('admin.release-attention'))
