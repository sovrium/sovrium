/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The French register of the engine's words: those an app shows its own
 * visitors and members say « vous », since the app is the one speaking and
 * the engine cannot know how it addresses its public. Only the console's
 * table, Sovrium's own voice, keeps « tu ».
 *
 * The detector reads words, never substrings, so « tableau », « tester »,
 * « étape », « bouton » or « attente » are not « ta », « te » or « ton ». It
 * flags:
 *
 * - the « tu » pronouns and possessives as whole words: tu, te, toi, ta, tes,
 *   and the elided t’ (« t’a envoyé »);
 * - « ton », except as the noun after an article or a determiner (« le ton »);
 * - an imperative joined to a pronoun by a hyphen whose verb does not end in
 *   « -ez » (« Vérifie-le », « Demande-en »; « Vérifiez-le » passes);
 * - a sentence opening on a « tu » imperative from a fixed list of the verbs
 *   the engine's words use (« Essaie », « Saisis », « Choisis »…); the « -ez »
 *   form of each passes.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { CONSOLE_UI_STRINGS } from './interpreter-ui-strings-console'

/** The « tu » imperatives which open a sentence. */
const TU_IMPERATIVES: ReadonlySet<string> = new Set([
  'active',
  'ajoute',
  'appuie',
  'choisis',
  'clique',
  'confirme',
  'copie',
  'demande',
  'dépose',
  'dessine',
  'efface',
  'entre',
  'envoie',
  'essaie',
  'garde',
  'lis',
  'ouvre',
  'patiente',
  'recharge',
  'relis',
  'renvoie',
  'réessaie',
  'saisis',
  'scanne',
  'sélectionne',
  'signe',
  'vérifie',
])

/** The words that make « ton » the noun (« le ton »), never the possessive. */
/** The « vous » imperatives that do not end in -ez: « Faites-la », « Dites-le ». */
const VOUS_IRREGULAR_IMPERATIVES: ReadonlySet<string> = new Set(['faites', 'dites'])

const NOUN_TON_BEFORE: ReadonlySet<string> = new Set(['le', 'un', 'du', 'de', 'au', 'ce', 'même'])

const WORD = /[\p{L}]+(?:[’'][\p{L}]+)?/gu

/** The « tu » forms `text` holds, each as written; empty when it says « vous » or neither. */
const tuFormsIn = (text: string): readonly string[] => {
  const lower = text.toLowerCase()
  const words = [...lower.matchAll(WORD)].map((match) => match[0])
  const pronouns = words.flatMap((word, index) => {
    if (/^t[’']\p{L}/u.test(word)) return [word]
    if (['tu', 'te', 'toi', 'ta', 'tes'].includes(word)) return [word]
    return word === 'ton' && !NOUN_TON_BEFORE.has(words[index - 1] ?? '') ? [word] : []
  })
  const hyphenated = [...lower.matchAll(/([\p{L}]+)-(le|la|les|en|moi|lui|y|toi)\b/gu)]
    .filter((match) => !(match[1] ?? '').endsWith('ez'))
    .filter((match) => !VOUS_IRREGULAR_IMPERATIVES.has(match[1] ?? ''))
    .map((match) => match[0])
  const openings = [...lower.matchAll(/(?:^|[.!?:;—]\s+|«\s*)([\p{L}]+)/gu)]
    .map((match) => match[1] ?? '')
    .filter((word) => TU_IMPERATIVES.has(word))
  return [...pronouns, ...hyphenated, ...openings]
}

describe('tuFormsIn', () => {
  test('flags the « tu » pronouns, possessives, imperatives and hyphenated imperatives', () => {
    expect(tuFormsIn('Si tu dois encore signer')).toEqual(['tu'])
    expect(tuFormsIn('la personne qui te l’a envoyé')).toEqual(['te'])
    expect(tuFormsIn('avant toi')).toEqual(['toi'])
    expect(tuFormsIn('ta signature et tes codes')).toEqual(['ta', 'tes'])
    expect(tuFormsIn('ce qui t’a été envoyé')).toEqual(['t’a'])
    expect(tuFormsIn('dans ton application')).toEqual(['ton'])
    expect(tuFormsIn('Ce code ne correspond pas. Vérifie-le.')).toEqual(['vérifie-le', 'vérifie'])
    expect(tuFormsIn('Essaie encore.')).toEqual(['essaie'])
  })

  test('passes the « vous » forms and words that merely contain tu, te, ta or ton', () => {
    expect(tuFormsIn('Vérifiez-le et saisissez-le à nouveau.')).toEqual([])
    expect(tuFormsIn('Essayez celui que votre application affiche.')).toEqual([])
    expect(tuFormsIn('Le tableau est vide ; testez l’étape suivante.')).toEqual([])
    expect(tuFormsIn('Ce bouton reste en attente, au même ton que la page.')).toEqual([])
    expect(tuFormsIn('Statut : actuel. Tutoriel en ligne.')).toEqual([])
    expect(tuFormsIn('Faites-la en plusieurs fois. Dites-le-nous.')).toEqual([])
  })
})

describe('French register of the engine words an app shows', () => {
  test('every French engine string outside the console table says « vous »', () => {
    const consoleKeys = new Set(Object.keys(CONSOLE_UI_STRINGS))
    const tu = Object.entries(INTERPRETER_UI_STRINGS)
      .filter(([key]) => !consoleKeys.has(key))
      .flatMap(([key, catalog]) => {
        const found = tuFormsIn(catalog['fr'] ?? '')
        return found.length === 0 ? [] : [`${key}: ${found.join(', ')}`]
      })
    expect(tu).toEqual([])
  })
})
