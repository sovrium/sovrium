/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of consent: a `consent-choice` (its toggle, its two
 * buttons and its status lines, for `analytics` and for any other purpose) and
 * the consent banner. Part of {@link INTERPRETER_UI_STRINGS}, which spreads
 * this table in; kept apart only so neither file outgrows its ceiling. English
 * is today's literal, French is built in, and an author renames any key under
 * `sovrium.<key>`.
 */
export const CONSENT_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /**
   * A `consent-choice` for `analytics`, when the author declares no text: the
   * toggle's name, the two buttons' words, its status while measured, while
   * turned off, while a browser privacy signal keeps it off, and without JavaScript.
   */
  'consent.analytics.label': { en: 'Measure my visits', fr: 'Mesurer mes visites' },
  'consent.analytics.grant': { en: 'Measure my visits', fr: 'Mesurer mes visites' },
  'consent.analytics.refuse': { en: 'Do not measure my visits', fr: 'Ne pas mesurer mes visites' },
  'consent.analytics.granted': {
    en: 'Your visits to this site are measured.',
    fr: 'Vos visites sur ce site sont mesurées.',
  },
  'consent.analytics.denied': {
    en: 'Your visits to this site are not measured.',
    fr: 'Vos visites sur ce site ne sont pas mesurées.',
  },
  'consent.analytics.signal': {
    en: 'Your browser asks sites not to measure visits, so this site does not.',
    fr: 'Votre navigateur demande aux sites de ne pas mesurer les visites, ce site ne les mesure donc pas.',
  },
  'consent.analytics.noScript': {
    en: 'JavaScript is off in this browser, so your visits are not measured.',
    fr: 'JavaScript est désactivé dans ce navigateur, vos visites ne sont donc pas mesurées.',
  },
  /** A `consent-choice` for any other purpose, when the author declares no text. */
  'consent.purpose.grant': { en: 'Allow', fr: 'Autoriser' },
  'consent.purpose.refuse': { en: 'Refuse', fr: 'Refuser' },
  'consent.purpose.granted': { en: 'On.', fr: 'Activé.' },
  'consent.purpose.denied': { en: 'Off.', fr: 'Désactivé.' },
  /** The consent banner's own text. */
  'consent.banner.title': { en: 'Your privacy choices', fr: 'Vos choix de confidentialité' },
  'consent.banner.description': {
    en: 'This site asks before it turns on the services below. If you refuse, they stay off. You can change your mind at any time.',
    fr: "Ce site vous demande votre accord avant d'activer les services ci-dessous. Si vous refusez, ils restent désactivés. Vous pouvez changer d'avis à tout moment.",
  },
  'consent.banner.policyLink': {
    en: 'Read the privacy policy',
    fr: 'Lire la politique de confidentialité',
  },
  'consent.banner.refuseAll': { en: 'Refuse all', fr: 'Tout refuser' },
  'consent.banner.acceptAll': { en: 'Accept all', fr: 'Tout accepter' },
  'consent.banner.saveChoices': { en: 'Save my choices', fr: 'Enregistrer mes choix' },
  'consent.banner.saved': { en: 'Your choice is saved.', fr: 'Votre choix est enregistré.' },
}
