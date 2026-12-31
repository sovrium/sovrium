/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the settings of an organisation say on a page: its name, the download
 * of what it holds, and the question that closes it. Part of the interpreter
 * catalogue; an author renames any key under `sovrium.<key>`. `{organization}`,
 * `{app}` and `{count}` are filled in by whoever draws the sentence.
 */
export const ORGANIZATION_SETTINGS_UI_STRINGS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  'organizations.settings.title': { en: 'Settings', fr: 'Paramètres' },
  'organizations.settings.name.title': { en: 'Name', fr: 'Nom' },
  'organizations.settings.name.help': {
    en: 'Everyone in the organisation sees it.',
    fr: 'Visible par toute l’organisation.',
  },
  'organizations.settings.name.save': { en: 'Save', fr: 'Enregistrer' },
  'organizations.settings.name.saved': {
    en: 'The new name is saved.',
    fr: 'Le nouveau nom est enregistré.',
  },
  'organizations.settings.name.empty': {
    en: 'Give your organisation a name.',
    fr: 'Donnez un nom à votre organisation.',
  },
  'organizations.settings.name.tooLong': {
    en: 'A name has at most {count} characters.',
    fr: 'Un nom compte au plus {count} caractères.',
  },
  'organizations.settings.data.title': { en: 'Your data', fr: 'Vos données' },
  'organizations.settings.data.lead': { en: 'Download everything', fr: 'Tout télécharger' },
  'organizations.settings.data.help': {
    en: 'One ZIP: the records, the files, the people.',
    fr: 'Un seul fichier ZIP : les enregistrements, les fichiers, les personnes.',
  },
  'organizations.settings.data.download': { en: 'Download', fr: 'Télécharger' },
  /** The page has to stay open: what is prepared arrives in it. */
  'organizations.settings.data.preparing': {
    en: 'Your download is being prepared. Keep this page open.',
    fr: 'Votre téléchargement se prépare. Gardez cette page ouverte.',
  },
  'organizations.settings.data.failed': {
    en: 'The download did not finish. Check your connection, then try again.',
    fr: 'Le téléchargement n’a pas abouti. Vérifiez votre connexion, puis réessayez.',
  },
  'organizations.settings.close.title': {
    en: 'Close {organization}',
    fr: 'Fermer {organization}',
  },
  'organizations.settings.close.lead': {
    en: 'Everyone loses access at once. Nothing is deleted at that moment.',
    fr: 'Tout le monde perd l’accès aussitôt. Rien n’est supprimé à ce moment-là.',
  },
  'organizations.settings.close.help': {
    en: 'Download the data first. You cannot once it is closed.',
    fr: 'Téléchargez d’abord les données. Ce ne sera plus possible après la fermeture.',
  },
  'organizations.settings.close.open': {
    en: 'Close the organisation',
    fr: 'Fermer l’organisation',
  },
  'organizations.close.title': {
    en: 'Close {organization}?',
    fr: 'Fermer {organization} ?',
  },
  'organizations.close.stops': {
    en: 'Its {count} people lose access at once. Its API keys, connected apps and waiting invitations stop working. Nobody can open it again.',
    fr: 'Ses {count} personnes perdent l’accès aussitôt. Ses clés d’API, ses applications connectées et ses invitations en attente cessent de fonctionner. Personne ne pourra la rouvrir.',
  },
  /** The same, when she is the only one in it. */
  'organizations.close.stopsOne': {
    en: 'Its only person loses access at once. Its API keys, connected apps and waiting invitations stop working. Nobody can open it again.',
    fr: 'La seule personne qui y travaille perd l’accès aussitôt. Ses clés d’API, ses applications connectées et ses invitations en attente cessent de fonctionner. Personne ne pourra la rouvrir.',
  },
  'organizations.close.keeps': {
    en: 'Its data is kept until {app} erases it. Download it first: you cannot once it is closed.',
    fr: 'Ses données sont conservées jusqu’à ce que {app} les efface. Téléchargez-les d’abord : ce ne sera plus possible après la fermeture.',
  },
  'organizations.close.type': {
    en: 'Type {organization} to confirm',
    fr: 'Saisissez {organization} pour confirmer',
  },
  /** It was given another name while the question was open. */
  'organizations.close.renamed.title': {
    en: 'Its name changed meanwhile',
    fr: 'Son nom a changé entre-temps',
  },
  'organizations.close.renamed.body': {
    en: 'Nothing was closed. Type its new name to close it.',
    fr: 'Rien n’a été fermé. Saisissez son nouveau nom pour la fermer.',
  },
  'organizations.close.confirm': { en: 'Close it', fr: 'La fermer' },
}
