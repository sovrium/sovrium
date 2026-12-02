/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the panels a page's AI buttons open: the summary
 * of a view (`openAiSummary`, `aiSummary.*`) and the drafts of records
 * (`openAiDrafts`, `aiDrafts.*`). Part of the interpreter catalogue
 * through the controls table; English is the panel's own literal word for
 * word, and an author renames any key under `sovrium.<key>`.
 */
export const AI_ACTION_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'aiSummary.title': { en: 'Summary', fr: 'Résumé' },
  'aiSummary.working': { en: 'Writing the summary…', fr: 'Rédaction du résumé…' },
  'aiSummary.truncated': {
    en: 'Written from the first {read} of {total} rows.',
    fr: 'Rédigé à partir des {read} premières lignes sur {total}.',
  },
  'aiSummary.question': { en: 'Ask about these rows', fr: 'Poser une question sur ces lignes' },
  'aiSummary.ask': { en: 'Ask', fr: 'Demander' },
  'aiSummary.close': { en: 'Close', fr: 'Fermer' },
  'aiSummary.failed': {
    en: 'The summary could not be written. Try again in a moment.',
    fr: 'Le résumé n’a pas pu être rédigé. Réessayez dans un instant.',
  },
  'aiSummary.limit': {
    en: 'You have used your AI allowance for now.',
    fr: 'Vous avez utilisé votre quota d’IA pour le moment.',
  },
  'aiSummary.dayLimit': {
    en: 'This assistant has reached its limit for today. It starts again at midnight UTC.',
    fr: 'Cet assistant a atteint sa limite pour aujourd’hui. Il reprend à minuit UTC.',
  },
  'aiSummary.busy': {
    en: 'Too many requests. Try again in a moment.',
    fr: 'Trop de demandes. Réessayez dans un instant.',
  },
  'aiSummary.unavailable': {
    en: 'The assistant is unavailable right now.',
    fr: 'L’assistant n’est pas disponible pour le moment.',
  },
  'aiDrafts.title': { en: 'Draft with AI', fr: 'Rédiger avec l’IA' },
  'aiDrafts.prompt': { en: 'What to write', fr: 'Quoi écrire' },
  'aiDrafts.count': { en: 'How many', fr: 'Combien' },
  'aiDrafts.draft': { en: 'Draft', fr: 'Rédiger' },
  'aiDrafts.working': { en: 'Drafting…', fr: 'Rédaction…' },
  'aiDrafts.create': { en: 'Create records', fr: 'Créer les enregistrements' },
  'aiDrafts.remove': { en: 'Remove', fr: 'Retirer' },
  'aiDrafts.cancel': { en: 'Cancel', fr: 'Annuler' },
  'aiDrafts.failed': {
    en: 'No drafts could be written. Try again in a moment.',
    fr: 'Aucun brouillon n’a pu être rédigé. Réessayez dans un instant.',
  },
  'aiDrafts.limit': {
    en: 'You have used your AI allowance for now.',
    fr: 'Vous avez utilisé votre quota d’IA pour le moment.',
  },
  'aiDrafts.dayLimit': {
    en: 'This assistant has reached its limit for today. It starts again at midnight UTC.',
    fr: 'Cet assistant a atteint sa limite pour aujourd’hui. Il reprend à minuit UTC.',
  },
  'aiDrafts.busy': {
    en: 'Too many requests. Try again in a moment.',
    fr: 'Trop de demandes. Réessayez dans un instant.',
  },
  'aiDrafts.unavailable': {
    en: 'The assistant is unavailable right now.',
    fr: 'L’assistant n’est pas disponible pour le moment.',
  },
  'aiDrafts.createFailed': {
    en: '{count} drafts could not be created. Check them and try again.',
    fr: '{count} brouillons n’ont pas pu être créés. Vérifiez-les et réessayez.',
  },
}
