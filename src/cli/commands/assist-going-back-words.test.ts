/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  LINE_MAX_LENGTH,
  unfinishedChangeWords,
  stoppedOnTheWayWords,
  wentBackWords,
} from './assist-going-back-words'

const NOTES = [{ what: 'note of steps', count: 2 }]
const NOT_YET =
  ' Not back yet: 2 note of steps. Go back to before that change once more to bring them.'

describe('wentBackWords()', () => {
  test('quotes the first line of the change as it is when all is back', () => {
    expect(wentBackWords('en', 'Shown\nto viewers', [])).toBe('Went back to before: Shown')
    expect(wentBackWords('fr', 'Note retirée.', [])).toBe('Retour à avant : Note retirée.')
  })

  test('ends with what is not back yet, after one full stop', () => {
    for (const line of ['Removed the note', 'Removed the note.'])
      expect(wentBackWords('en', line, NOTES)).toBe(
        `Went back to before: Removed the note.${NOT_YET}`
      )
    expect(wentBackWords('en', 'Which one?', NOTES)).toBe(
      `Went back to before: Which one?${NOT_YET}`
    )
    expect(wentBackWords('fr', 'Note retirée.', NOTES)).toBe(
      'Retour à avant : Note retirée. Pas encore revenu : 2 note of steps. Reviens encore une fois avant ce changement pour les récupérer.'
    )
  })

  test('cuts the change it quotes to fit, never what is not back yet', () => {
    const long = wentBackWords('en', 'a'.repeat(600), NOTES)
    expect(long).toHaveLength(LINE_MAX_LENGTH)
    expect(long).toEndWith(`a.${NOT_YET}`)
    const many = Array.from({ length: 60 }, (_, at) => ({ what: `detail ${at}`, count: at }))
    const said = wentBackWords('en', 'a'.repeat(600), many)
    expect(said.length).toBeLessThanOrEqual(LINE_MAX_LENGTH)
    expect(said).toContain('a. Not back yet: 0 detail 0, 1 detail 1, ')
    expect(said).toEndWith('…. Go back to before that change once more to bring them.')
  })

  test('leaves out when the change it quotes showed, whatever the language of its line', () => {
    const lines = [
      ['Added St. Mascot to Companies.', 'It is already live in your app.'],
      ['Added St. Mascot to Companies.', 'You will see it the next time the app starts.'],
      ['Détail « St. Mascot » ajouté à Sociétés.', 'C’est déjà visible dans ton app.'],
      ['Détail « St. Mascot » ajouté à Sociétés.', 'Tu le verras au prochain démarrage de l’app.'],
    ] as const
    for (const [change, shows] of lines) {
      const line = `${change} ${shows}`
      expect(wentBackWords('en', line, [])).toBe(`Went back to before: ${change}`)
      expect(wentBackWords('fr', line, NOTES)).toStartWith(`Retour à avant : ${change} Pas encore`)
      // A line written before, quoted by a going back on it.
      expect(wentBackWords('en', `Went back to before: ${line}`, [])).toBe(
        `Went back to before: Went back to before: ${change}`
      )
    }
  })

  test('leaves out what the line it quotes said was not back then', () => {
    const line = wentBackWords('fr', 'Note retirée.', NOTES)
    expect(wentBackWords('en', line, [])).toBe(
      'Went back to before: Retour à avant : Note retirée.'
    )
  })
})

describe('stoppedOnTheWayWords()', () => {
  test('quotes the change and says to go back once more, in the language of the window', () => {
    expect(stoppedOnTheWayWords('en', 'Added Phone to Clients')).toBe(
      'Going back stopped on the way: Added Phone to Clients. Go back to before that change once more to bring everything back.'
    )
    expect(stoppedOnTheWayWords('fr', 'Added Phone to Clients.')).toBe(
      'Retour arrêté en chemin : Added Phone to Clients. Reviens encore une fois avant ce changement pour que tout soit revenu.'
    )
  })

  test('is cut in the change it quotes, and quoted without its own end', () => {
    const long = stoppedOnTheWayWords('fr', 'a'.repeat(600))
    expect(long).toHaveLength(LINE_MAX_LENGTH)
    expect(long).toEndWith(
      'a. Reviens encore une fois avant ce changement pour que tout soit revenu.'
    )
    for (const locale of ['en', 'fr'] as const) {
      const line = stoppedOnTheWayWords(locale, 'Added Phone.')
      expect(wentBackWords('en', line, [])).toBe(
        `Went back to before: ${line.slice(0, line.indexOf('.') + 1)}`
      )
    }
  })
})

describe('unfinishedChangeWords()', () => {
  test('says what the change took, when it took something', () => {
    expect(unfinishedChangeWords('en', NOTES)).toBe(
      'A change was left unfinished. It took 2 note of steps.'
    )
    expect(unfinishedChangeWords('fr', NOTES)).toBe(
      'Une modification n’est pas allée au bout. Elle a retiré 2 note of steps.'
    )
    expect(unfinishedChangeWords('en', [])).toBe('A change was left unfinished.')
    expect(unfinishedChangeWords('fr', [{ what: 'note of steps', count: 0 }])).toBe(
      'Une modification n’est pas allée au bout.'
    )
  })
})
