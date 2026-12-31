/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The noun a console count prints after its number, per console language and
 * inflected for that number: « 1 sign-in provider », « 2 fournisseurs
 * d’identité », « 0 pages » but « 0 page ».
 *
 * The number decides the form through the language's own plural rule
 * (`Intl.PluralRules`), never "1 is singular, the rest plural": French reads 0
 * in the singular. Each noun is written whole in both forms, so a French plural
 * inflects the head of a compound (« fournisseurs d’identité ») rather than
 * gaining a trailing `s`. Kept beside the other console words for engine
 * names, which no app config declares and so no app dictionary can translate.
 */

import type { ConsoleLanguage } from './operator-language'

/** A noun's two forms: for a count the plural rule calls `one`, and for every other. */
interface NounForms {
  readonly one: string
  readonly other: string
}

/** The noun for a kind the table does not name: a configuration setting. */
const SETTING: Readonly<Record<ConsoleLanguage, NounForms>> = {
  en: { one: 'setting', other: 'settings' },
  fr: { one: 'réglage', other: 'réglages' },
}

/**
 * Each counted kind, by its English singular as the engine names it (`sso`,
 * `action template`), in the console's two languages.
 */
const NOUNS: Readonly<Record<ConsoleLanguage, Readonly<Record<string, NounForms>>>> = {
  en: {
    sso: { one: 'sign-in provider', other: 'sign-in providers' },
    connection: { one: 'connection', other: 'connections' },
    automation: { one: 'automation', other: 'automations' },
    'action template': { one: 'action template', other: 'action templates' },
    action: { one: 'action', other: 'actions' },
    webhook: { one: 'webhook', other: 'webhooks' },
    table: { one: 'table', other: 'tables' },
    field: { one: 'field', other: 'fields' },
    form: { one: 'form', other: 'forms' },
    page: { one: 'page', other: 'pages' },
    agent: { one: 'agent', other: 'agents' },
    bucket: { one: 'bucket', other: 'buckets' },
    view: { one: 'view', other: 'views' },
    link: { one: 'link', other: 'links' },
    role: { one: 'role', other: 'roles' },
    team: { one: 'team', other: 'teams' },
    member: { one: 'member', other: 'members' },
    banned: { one: 'banned', other: 'banned' },
  },
  fr: {
    sso: { one: 'fournisseur d’identité', other: 'fournisseurs d’identité' },
    connection: { one: 'connexion', other: 'connexions' },
    automation: { one: 'automatisation', other: 'automatisations' },
    'action template': { one: 'modèle d’action', other: 'modèles d’action' },
    action: { one: 'action', other: 'actions' },
    webhook: { one: 'webhook', other: 'webhooks' },
    table: { one: 'table', other: 'tables' },
    field: { one: 'champ', other: 'champs' },
    form: { one: 'formulaire', other: 'formulaires' },
    page: { one: 'page', other: 'pages' },
    agent: { one: 'agent', other: 'agents' },
    bucket: { one: 'bucket', other: 'buckets' },
    view: { one: 'vue', other: 'vues' },
    link: { one: 'lien', other: 'liens' },
    role: { one: 'rôle', other: 'rôles' },
    team: { one: 'équipe', other: 'équipes' },
    member: { one: 'membre', other: 'membres' },
    banned: { one: 'banni', other: 'bannis' },
  },
}

/** Each console language's plural rule, built once: the rules are immutable. */
const PLURAL_RULES: Readonly<Record<ConsoleLanguage, Intl.PluralRules>> = {
  en: new Intl.PluralRules('en-US'),
  fr: new Intl.PluralRules('fr-FR'),
}

/** The two forms of `kind`'s noun in `language`; a setting for a kind the table does not name. */
const formsOf = (kind: string, language: ConsoleLanguage): NounForms =>
  NOUNS[language][kind] ?? SETTING[language]

/**
 * The noun `count` things of `kind` read as in `language`, without the number:
 * `countNoun('sso', 2, 'fr')` → `fournisseurs d’identité`.
 */
export const countNoun = (kind: string, count: number, language: ConsoleLanguage): string => {
  const forms = formsOf(kind, language)
  return PLURAL_RULES[language].select(count) === 'one' ? forms.one : forms.other
}
