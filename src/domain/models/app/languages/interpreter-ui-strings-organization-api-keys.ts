/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the API keys of an organisation say on a page: the list, what each key
 * may do, the dialog that makes one and the question that ends one. Part of
 * the interpreter catalogue; an author renames any key under `sovrium.<key>`.
 * `{organization}`, `{key}`, `{name}`, `{table}`, `{automations}` and `{mayDo}`
 * are filled in by whoever draws the sentence.
 */
export const ORGANIZATION_API_KEYS_UI_STRINGS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  'organizations.apiKeys.title': { en: 'API keys', fr: 'Clés d’API' },
  'organizations.apiKeys.intro': {
    en: 'Every key that works in {organization}, whoever holds it.',
    fr: 'Toutes les clés qui fonctionnent dans {organization}, quel que soit leur détenteur.',
  },
  'organizations.apiKeys.titleMine': {
    en: 'Your API keys in {organization}',
    fr: 'Vos clés d’API dans {organization}',
  },
  'organizations.apiKeys.introMine': {
    en: 'A key works only in the organisation it was made in. Change organisation to see your other keys.',
    fr: 'Une clé ne fonctionne que dans l’organisation où elle a été créée. Changez d’organisation pour voir vos autres clés.',
  },
  'organizations.apiKeys.columns.name': { en: 'Name', fr: 'Nom' },
  'organizations.apiKeys.columns.holder': { en: 'Held by', fr: 'Détenteur' },
  'organizations.apiKeys.columns.mayDo': { en: 'May do', fr: 'Autorisation' },
  'organizations.apiKeys.columns.created': { en: 'Created', fr: 'Créée le' },
  'organizations.apiKeys.columns.lastUsed': { en: 'Last used', fr: 'Dernier usage' },
  'organizations.apiKeys.never': { en: 'Never', fr: 'Jamais' },
  'organizations.apiKeys.unnamed': { en: 'Key without a name', fr: 'Clé sans nom' },
  'organizations.apiKeys.mayDo.readOnly': { en: 'Read only', fr: 'Lecture seule' },
  'organizations.apiKeys.mayDo.everythingTheirs': {
    en: 'Everything they can do',
    fr: 'Tout ce que cette personne peut faire',
  },
  'organizations.apiKeys.mayDo.everythingYours': {
    en: 'Everything you can do',
    fr: 'Tout ce que vous pouvez faire',
  },
  'organizations.apiKeys.mayDo.records': {
    en: 'Some records of {table}',
    fr: 'Certains enregistrements de {table}',
  },
  'organizations.apiKeys.mayDo.automations': {
    en: 'Read, and start {automations}',
    fr: 'Lire, et lancer {automations}',
  },
  /** Around what it may do, for a key the MCP server alone takes. */
  'organizations.apiKeys.mayDo.mcpOnly': {
    en: '{mayDo}, through MCP only',
    fr: '{mayDo}, par MCP uniquement',
  },
  /** The same, for a key the MCP server refuses. */
  'organizations.apiKeys.mayDo.apiOnly': {
    en: '{mayDo}, through the API only',
    fr: '{mayDo}, par l’API uniquement',
  },
  'organizations.apiKeys.create': { en: 'Create a key', fr: 'Créer une clé' },
  'organizations.apiKeys.empty.title': {
    en: 'No key yet',
    fr: 'Aucune clé pour l’instant',
  },
  'organizations.apiKeys.empty.body': {
    en: 'Create a key to connect another tool to {organization}.',
    fr: 'Créez une clé pour connecter un autre outil à {organization}.',
  },
  'organizations.apiKeys.new.title': {
    en: 'Create an API key for {organization}',
    fr: 'Créer une clé d’API pour {organization}',
  },
  'organizations.apiKeys.new.intro': {
    en: 'The key acts as you, in {organization} only. You see it once, right after you create it.',
    fr: 'La clé agit en votre nom, dans {organization} uniquement. Vous ne la voyez qu’une fois, juste après sa création.',
  },
  'organizations.apiKeys.new.fields.name': { en: 'Name', fr: 'Nom' },
  'organizations.apiKeys.new.fields.mayDo': { en: 'May do', fr: 'Autorisation' },
  'organizations.apiKeys.new.nameEmpty': {
    en: 'Give the key a name, so you know later what uses it.',
    fr: 'Donnez un nom à la clé, pour savoir plus tard ce qui l’utilise.',
  },
  'organizations.apiKeys.new.submit': { en: 'Create the key', fr: 'Créer la clé' },
  'organizations.apiKeys.new.failed.title': {
    en: 'The key was not created',
    fr: 'La clé n’a pas été créée',
  },
  'organizations.apiKeys.made.title': { en: 'Copy your new key', fr: 'Copiez votre nouvelle clé' },
  'organizations.apiKeys.made.body': {
    en: 'This is the only time you see it, and it works for one year. Paste it into the tool that uses it, or keep it in a password manager.',
    fr: 'Vous ne la verrez plus ensuite, et elle fonctionne pendant un an. Collez-la dans l’outil qui l’utilise, ou gardez-la dans un gestionnaire de mots de passe.',
  },
  'organizations.apiKeys.made.field': { en: 'API key', fr: 'Clé d’API' },
  'organizations.apiKeys.made.copy': { en: 'Copy', fr: 'Copier' },
  'organizations.apiKeys.made.copied': { en: 'Copied', fr: 'Copiée' },
  'organizations.apiKeys.made.copyFailed': {
    en: 'It could not be copied. Select the key and copy it yourself.',
    fr: 'La copie n’a pas abouti. Sélectionnez la clé et copiez-la vous-même.',
  },
  'organizations.apiKeys.made.done': { en: 'Done', fr: 'Terminé' },
  'organizations.apiKeys.revoke': { en: 'Revoke', fr: 'Révoquer' },
  /** The same button, as it is read aloud: one line has one of each. */
  'organizations.apiKeys.revokeNamed': { en: 'Revoke {key}', fr: 'Révoquer {key}' },
  'organizations.apiKeys.revokeAsk.title': { en: 'Revoke {key}?', fr: 'Révoquer {key} ?' },
  'organizations.apiKeys.revokeAsk.body': {
    en: '{name} holds this key. Whatever uses it stops working at once, and it cannot be brought back.',
    fr: '{name} détient cette clé. Tout ce qui l’utilise cesse aussitôt de fonctionner, et elle ne peut pas être rétablie.',
  },
  /** The question about a key of her own. */
  'organizations.apiKeys.revokeAsk.bodyMine': {
    en: 'Whatever uses this key stops working at once, and it cannot be brought back.',
    fr: 'Tout ce qui utilise cette clé cesse aussitôt de fonctionner, et elle ne peut pas être rétablie.',
  },
  'organizations.apiKeys.revokeAsk.keep': { en: 'Keep it', fr: 'La garder' },
  'organizations.apiKeys.revokeAsk.confirm': { en: 'Revoke the key', fr: 'Révoquer la clé' },
}
