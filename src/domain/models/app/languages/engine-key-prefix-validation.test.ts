/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ENGINE_KEY_NOTICE_TOKENS,
  ENGINE_KEY_RETIRED_TOKEN,
  ENGINE_KEY_UNPREFIXED_TOKEN,
  FORM_WORDS_FALLBACK_TOKEN,
  collectEngineKeyNotices,
  collectFormWordsFallbackNotices,
  collectRenamedEngineKeyRefusals,
  collectRetiredEngineKeyNotices,
  collectUnprefixedEngineKeyNotices,
} from './engine-key-prefix-validation'
import { FORM_WORD_KEYS } from './form-words'
import {
  INTERPRETER_UI_STRINGS,
  LEGACY_BARE_ENGINE_KEYS,
  RETIRED_ENGINE_KEYS,
} from './interpreter-ui-strings'
import { resolveInterpreterString } from './translation-resolver'
import type { Languages } from './language'

const withTranslations = (translations: Languages['translations']): Languages => ({
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
  translations,
})

describe('collectUnprefixedEngineKeyNotices', () => {
  test('no languages, no translations, no notice', () => {
    expect(collectUnprefixedEngineKeyNotices(undefined)).toEqual([])
    expect(collectUnprefixedEngineKeyNotices(withTranslations(undefined))).toEqual([])
  })

  test('one bare legacy key reads as this sentence, word for word', () => {
    expect(
      collectUnprefixedEngineKeyNotices(withTranslations({ en: { 'datatable.newRecord': 'Add' } }))
    ).toEqual([
      "engine-key-unprefixed: languages.translations.en['datatable.newRecord'] overrides engine interface text under its bare name, which is deprecated — write it as 'sovrium.datatable.newRecord'. The bare name still works for the ten keys that accepted it before the prefix.",
    ])
  })

  test('every occurrence in every language lands in ONE notice', () => {
    const notices = collectUnprefixedEngineKeyNotices(
      withTranslations({
        en: { 'confirmGate.cancel': 'Keep it', 'hero.title': 'Hi' },
        fr: { 'recordDrawer.save': 'Valider' },
      })
    )
    expect(notices).toHaveLength(1)
    expect(notices[0]).toStartWith(`${ENGINE_KEY_UNPREFIXED_TOKEN}: `)
    expect(notices[0]).toContain("languages.translations.en['confirmGate.cancel']")
    expect(notices[0]).toContain("'sovrium.confirmGate.cancel'")
    expect(notices[0]).toContain("languages.translations.fr['recordDrawer.save']")
    expect(notices[0]).toContain("'sovrium.recordDrawer.save'")
    expect(notices[0]).not.toContain('hero.title')
  })

  test("a bare catalogue key that is not one of the ten is the author's own", () => {
    expect(
      collectUnprefixedEngineKeyNotices(
        withTranslations({ en: { 'form.submit': 'Book a call', 'datatable.columns': 'Fields' } })
      )
    ).toEqual([])
  })

  test('a prefixed key earns nothing', () => {
    expect(
      collectUnprefixedEngineKeyNotices(
        withTranslations({ en: { 'sovrium.datatable.newRecord': 'Add client' } })
      )
    ).toEqual([])
  })

  test('the legacy list holds ten keys', () => {
    expect(LEGACY_BARE_ENGINE_KEYS).toHaveLength(10)
  })
})

describe('collectRetiredEngineKeyNotices', () => {
  test('no languages, no translations, no notice', () => {
    expect(collectRetiredEngineKeyNotices(undefined)).toEqual([])
    expect(collectRetiredEngineKeyNotices(withTranslations(undefined))).toEqual([])
  })

  test('an override of a retired key reads as this sentence, word for word', () => {
    expect(
      collectRetiredEngineKeyNotices(
        withTranslations({
          fr: {
            'sovrium.filePreview.cannotShow': 'Téléchargez-le.',
            'sovrium.datatable.newRecord': 'Ajouter',
          },
        })
      )
    ).toEqual([
      "engine-key-retired: languages.translations.fr['sovrium.filePreview.cannotShow'] overrides engine interface text that is no longer drawn anywhere, so it changes nothing. Delete it.",
    ])
  })

  test('every language lands in ONE notice', () => {
    const notices = collectRetiredEngineKeyNotices(
      withTranslations({
        en: { 'sovrium.filePreview.cannotShow': 'Download it.' },
        fr: { 'sovrium.filePreview.cannotShow': 'Téléchargez-le.' },
      })
    )
    expect(notices).toHaveLength(1)
    expect(notices[0]).toStartWith(`${ENGINE_KEY_RETIRED_TOKEN}: `)
    expect(notices[0]).toContain("languages.translations.en['sovrium.filePreview.cannotShow']")
    expect(notices[0]).toContain("languages.translations.fr['sovrium.filePreview.cannotShow']")
    expect(notices[0]).toContain('so they change nothing. Delete them.')
  })

  test('an override of a key the engine still draws earns no notice', () => {
    expect(
      collectRetiredEngineKeyNotices(
        withTranslations({
          en: { 'sovrium.datatable.createFailed': 'Couldn’t save the record. Try again.' },
          fr: { 'sovrium.datatable.createFailed': 'Impossible d’enregistrer. Réessaie.' },
        })
      )
    ).toEqual([])
    expect(RETIRED_ENGINE_KEYS).not.toContain('datatable.createFailed')
  })

  test('an override of the dialog label, drawn nowhere, earns the notice', () => {
    expect(
      collectRetiredEngineKeyNotices(
        withTranslations({ fr: { 'sovrium.dialog.label': 'Fenêtre' } })
      )
    ).toEqual([
      "engine-key-retired: languages.translations.fr['sovrium.dialog.label'] overrides engine interface text that is no longer drawn anywhere, so it changes nothing. Delete it.",
    ])
  })

  test("the filter bar's Apply word is accepted and named as drawn nowhere", () => {
    expect(
      collectRetiredEngineKeyNotices(
        withTranslations({ fr: { 'sovrium.filterBar.apply': 'Filtrer' } })
      )
    ).toEqual([
      "engine-key-retired: languages.translations.fr['sovrium.filterBar.apply'] overrides engine interface text that is no longer drawn anywhere, so it changes nothing. Delete it.",
    ])
  })

  test("the bare spelling is the author's own vocabulary", () => {
    expect(
      collectRetiredEngineKeyNotices(withTranslations({ en: { 'filePreview.cannotShow': 'x' } }))
    ).toEqual([])
  })

  test('a retired key is still in the catalogue', () => {
    expect(RETIRED_ENGINE_KEYS).toContain('filePreview.cannotShow')
    expect(RETIRED_ENGINE_KEYS).toContain('datatable.search')
    expect(RETIRED_ENGINE_KEYS).toContain('dialog.label')
    expect(RETIRED_ENGINE_KEYS).toContain('filterBar.apply')
    RETIRED_ENGINE_KEYS.forEach((key) => expect(INTERPRETER_UI_STRINGS).toHaveProperty([key]))
  })
})

describe('collectEngineKeyNotices', () => {
  test('a bare legacy key and a retired key earn one notice each, bare first', () => {
    const notices = collectEngineKeyNotices(
      withTranslations({
        en: { 'sovrium.filePreview.cannotShow': 'x', 'datatable.save': 'Keep' },
      })
    )
    expect(notices).toHaveLength(2)
    expect(notices[0]).toStartWith(`${ENGINE_KEY_UNPREFIXED_TOKEN}: `)
    expect(notices[1]).toStartWith(`${ENGINE_KEY_RETIRED_TOKEN}: `)
  })
})

describe('collectRenamedEngineKeyRefusals', () => {
  test('refuses each override under the former name, naming where it is and the new key', () => {
    const refusals = collectRenamedEngineKeyRefusals({
      languages: withTranslations({
        en: { 'sovrium.forms.notYetOpen': 'Opens in March' },
        fr: { 'sovrium.forms.notYetOpen': 'Ouvre en mars' },
      }),
    })
    expect(refusals).toHaveLength(2)
    expect(refusals[1]).toContain("languages.translations.fr['sovrium.forms.notYetOpen']")
    expect(refusals[1]).toContain("'sovrium.form.notYetOpen'")
    expect(refusals[1]).toContain('Rename the key.')
    expect(refusals[1]).not.toMatch(/still read|\d+\.\d+\.\d+/)
  })

  test('refuses nothing for the new name, or a config it cannot read', () => {
    expect(
      collectRenamedEngineKeyRefusals({
        languages: withTranslations({ fr: { 'sovrium.form.notYetOpen': 'x' } }),
      })
    ).toEqual([])
    expect(collectRenamedEngineKeyRefusals(undefined)).toEqual([])
    expect(collectRenamedEngineKeyRefusals({ languages: { translations: 'x' } })).toEqual([])
  })

  test('the former name earns no notice: it is refused instead', () => {
    expect(
      collectEngineKeyNotices(withTranslations({ en: { 'sovrium.forms.notYetOpen': 'x' } }))
    ).toEqual([])
  })

  test('the former name is never read, and the new one rewords the text', () => {
    const former = withTranslations({ fr: { 'sovrium.forms.notYetOpen': 'Ouvre en mars' } })
    expect(resolveInterpreterString('form.notYetOpen', 'fr', former)).not.toBe('Ouvre en mars')
    const both = withTranslations({
      fr: {
        'sovrium.forms.notYetOpen': 'Ouvre en mars',
        'sovrium.form.notYetOpen': 'Revenez le 1er mars',
      },
    })
    expect(resolveInterpreterString('form.notYetOpen', 'fr', both)).toBe('Revenez le 1er mars')
  })
})

const welshApp = (welsh: Readonly<Record<string, string>> = {}): Languages => ({
  default: 'fr',
  fallback: 'fr',
  supported: [
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    { code: 'cy', locale: 'cy-GB', label: 'Cymraeg', direction: 'ltr' },
    { code: 'de', locale: 'de-DE', label: 'Deutsch', direction: 'ltr' },
  ],
  translations: { cy: welsh },
})

describe('form-words-fallback', () => {
  test('names each declared language the engine does not ship, its fallback and the words left', () => {
    const [notice, ...rest] = collectFormWordsFallbackNotices(welshApp(), true)
    expect(rest).toEqual([])
    expect(notice).toBe(
      `${FORM_WORDS_FALLBACK_TOKEN}: forms served in Cymraeg (cy) show ${FORM_WORD_KEYS.length} built-in words in Français (fr); add sovrium.<key> entries under languages.translations.cy to word them`
    )
  })

  test('counts only the words the app has not written in that language', () => {
    const [notice] = collectFormWordsFallbackNotices(
      welshApp({ 'sovrium.form.submit': 'Anfon', 'sovrium.form.next': 'Nesaf' }),
      true
    )
    expect(notice).toContain(`show ${FORM_WORD_KEYS.length - 2} built-in words`)
  })

  test('says nothing for an app without a form, or one declaring only shipped languages', () => {
    expect(collectFormWordsFallbackNotices(welshApp(), false)).toEqual([])
    expect(collectFormWordsFallbackNotices(withTranslations({}), true)).toEqual([])
  })

  test('is printed by validate beside the other engine-key notices, and at startup', () => {
    expect(collectEngineKeyNotices(welshApp(), [{}])).toHaveLength(1)
    expect(collectEngineKeyNotices(welshApp())).toEqual([])
    expect(ENGINE_KEY_NOTICE_TOKENS).toContain(FORM_WORDS_FALLBACK_TOKEN)
  })
})
