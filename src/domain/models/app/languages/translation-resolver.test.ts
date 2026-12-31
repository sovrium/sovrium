/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  defaultLanguageTranslator,
  normalizeLanguageCode,
  resolveTranslation,
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
  resolveTranslationPattern,
  splitLeadingTranslationKey,
  resolveTranslationTokensDeep,
  collectTranslationsForKey,
  readerLanguageTranslator,
  consoleLabelTranslators,
} from './translation-resolver'
import type { Languages } from '@/domain/models/app/languages'

describe('normalizeLanguageCode', () => {
  test('should return exact match when found', () => {
    const translations = { 'en-US': { hello: 'Hello' }, fr: { hello: 'Bonjour' } }
    expect(normalizeLanguageCode('en-US', translations)).toBe('en-US')
  })

  test('should fall back to base language code', () => {
    const translations = { en: { hello: 'Hello' }, fr: { hello: 'Bonjour' } }
    expect(normalizeLanguageCode('en-US', translations)).toBe('en')
  })

  test('should fall back to base language for fr-FR', () => {
    const translations = { fr: { hello: 'Bonjour' }, en: { hello: 'Hello' } }
    expect(normalizeLanguageCode('fr-FR', translations)).toBe('fr')
  })

  test('should return original when no match found', () => {
    const translations = { en: { hello: 'Hello' } }
    expect(normalizeLanguageCode('de-DE', translations)).toBe('de-DE')
  })

  test('should handle empty translations', () => {
    expect(normalizeLanguageCode('en', {})).toBe('en')
  })
})

describe('resolveTranslation', () => {
  const mockLanguages: Languages = {
    supported: [
      { code: 'en', label: 'English' },
      { code: 'fr', label: 'Français' },
    ],
    default: 'en',
    translations: {
      en: { welcome: 'Welcome', goodbye: 'Goodbye' },
      fr: { welcome: 'Bienvenue' },
    },
  }

  test('should return translation for current language', () => {
    expect(resolveTranslation('welcome', 'fr', mockLanguages)).toBe('Bienvenue')
  })

  test('should fall back to default language when key missing', () => {
    expect(resolveTranslation('goodbye', 'fr', mockLanguages)).toBe('Goodbye')
  })

  test('should return key when translation not found in any language', () => {
    expect(resolveTranslation('unknown', 'fr', mockLanguages)).toBe('unknown')
  })

  test('should return key when no languages configured', () => {
    expect(resolveTranslation('hello', 'en', undefined)).toBe('hello')
  })

  test('should return key when no translations object', () => {
    const noTranslations: Languages = {
      supported: [{ code: 'en', label: 'English' }],
      default: 'en',
    }
    expect(resolveTranslation('hello', 'en', noTranslations)).toBe('hello')
  })

  test('should normalize language code for lookup', () => {
    expect(resolveTranslation('welcome', 'fr-FR', mockLanguages)).toBe('Bienvenue')
  })

  test('should use custom fallback language', () => {
    const languagesWithFallback: Languages = {
      ...mockLanguages,
      fallback: 'fr',
    }
    // Request in German (not found), fallback to fr
    expect(resolveTranslation('welcome', 'de', languagesWithFallback)).toBe('Bienvenue')
  })

  test('returns an empty value as the empty string, not the key', () => {
    const withEmpty: Languages = {
      ...mockLanguages,
      translations: { en: { subtitle: '' }, fr: {} },
    }
    expect(resolveTranslation('subtitle', 'en', withEmpty)).toBe('')
  })

  test('keeps an empty value in the current language instead of borrowing the fallback', () => {
    const blankedInFrench: Languages = {
      ...mockLanguages,
      translations: { en: { tagline: 'Seats are limited' }, fr: { tagline: '' } },
    }
    expect(resolveTranslation('tagline', 'fr', blankedInFrench)).toBe('')
  })

  test('falls back to an empty value in the fallback language when the current one lacks the key', () => {
    const emptyInEnglish: Languages = {
      ...mockLanguages,
      translations: { en: { tagline: '' }, fr: {} },
    }
    expect(resolveTranslation('tagline', 'fr', emptyInEnglish)).toBe('')
  })
})

describe('resolveTranslationPattern', () => {
  const mockLanguages: Languages = {
    supported: [
      { code: 'en', label: 'English' },
      { code: 'fr', label: 'Français' },
    ],
    default: 'en',
    translations: {
      en: { welcome: 'Welcome' },
      fr: { welcome: 'Bienvenue' },
    },
  }

  test('should resolve $t:key pattern', () => {
    expect(resolveTranslationPattern('$t:welcome', 'fr', mockLanguages)).toBe('Bienvenue')
  })

  test('should return original text when no pattern', () => {
    expect(resolveTranslationPattern('Hello world', 'fr', mockLanguages)).toBe('Hello world')
  })

  test('should return key when translation not found', () => {
    expect(resolveTranslationPattern('$t:unknown', 'fr', mockLanguages)).toBe('unknown')
  })

  test('should handle text without $t: prefix', () => {
    expect(resolveTranslationPattern('Just regular text', 'en', mockLanguages)).toBe(
      'Just regular text'
    )
  })

  test('should handle empty languages config', () => {
    expect(resolveTranslationPattern('$t:hello', 'en', undefined)).toBe('hello')
  })

  test('resolves a leading key and keeps the text after it', () => {
    expect(resolveTranslationPattern('$t:welcome[, $session.name]', 'fr', mockLanguages)).toBe(
      'Bienvenue[, $session.name]'
    )
    expect(resolveTranslationPattern('$t:welcome $session.email', 'en', mockLanguages)).toBe(
      'Welcome $session.email'
    )
    expect(resolveTranslationPattern('$t:welcome — La Varendouce', 'fr', mockLanguages)).toBe(
      'Bienvenue — La Varendouce'
    )
  })

  test('keeps a trailing full stop out of the key', () => {
    expect(resolveTranslationPattern('$t:welcome.', 'fr', mockLanguages)).toBe('Bienvenue.')
  })

  test('resolves a value with no key shape whole, as before', () => {
    expect(resolveTranslationPattern('$t:', 'fr', mockLanguages)).toBe('')
  })
})

describe('defaultLanguageTranslator', () => {
  const languages: Languages = {
    supported: [
      { code: 'en', label: 'English' },
      { code: 'fr', label: 'Français' },
    ],
    default: 'fr',
    translations: { en: { jobs: 'Jobs' }, fr: { jobs: 'Chantiers' } },
  }

  test('reads a $t: key in the default language, and leaves plain text alone', () => {
    const translate = defaultLanguageTranslator(languages)
    expect(translate('$t:jobs')).toBe('Chantiers')
    expect(translate('Invoices')).toBe('Invoices')
  })

  test('leaves plain text alone when no languages are declared', () => {
    expect(defaultLanguageTranslator(undefined)('Invoices')).toBe('Invoices')
  })
})

describe('splitLeadingTranslationKey', () => {
  test('splits a dotted key from the text that follows it', () => {
    expect(splitLeadingTranslationKey('$t:portal.dashboard.hello[, $session.name]')).toEqual({
      key: 'portal.dashboard.hello',
      rest: '[, $session.name]',
    })
  })

  test('keeps hyphens and underscores inside the key', () => {
    expect(splitLeadingTranslationKey('$t:nav.sign-in_link')).toEqual({
      key: 'nav.sign-in_link',
      rest: '',
    })
  })

  test('answers undefined for a value that does not open with a key', () => {
    expect(splitLeadingTranslationKey('Hello $t:welcome')).toBeUndefined()
    expect(splitLeadingTranslationKey('$t:')).toBeUndefined()
  })
})

describe('resolveTranslationTokensDeep', () => {
  const mockLanguages: Languages = {
    supported: [
      { code: 'en', label: 'English' },
      { code: 'fr', label: 'Français' },
    ],
    default: 'en',
    translations: {
      en: { 'nav.account': 'Account', 'nav.profile': 'View profile', 'nav.path': '/profile' },
      fr: { 'nav.account': 'Compte', 'nav.profile': 'Voir le profil', 'nav.path': '/fr/profil' },
    },
  }

  test('should resolve $t: tokens deeply in an island prop payload', () => {
    const payload = {
      triggerLabel: '$t:nav.account',
      menuItems: [{ label: '$t:nav.profile', action: { type: 'navigate', path: '$t:nav.path' } }],
    }
    expect(resolveTranslationTokensDeep(payload, 'fr-FR', mockLanguages)).toEqual({
      triggerLabel: 'Compte',
      menuItems: [{ label: 'Voir le profil', action: { type: 'navigate', path: '/fr/profil' } }],
    })
  })

  test('should leave non-token strings untouched', () => {
    expect(
      resolveTranslationTokensDeep({ label: 'Static', count: 3 }, 'fr', mockLanguages)
    ).toEqual({ label: 'Static', count: 3 })
  })

  test('should return value unchanged when no language context', () => {
    const payload = { triggerLabel: '$t:nav.account' }
    expect(resolveTranslationTokensDeep(payload, undefined, mockLanguages)).toBe(payload)
    expect(resolveTranslationTokensDeep(payload, 'fr', undefined)).toBe(payload)
  })
})

describe('collectTranslationsForKey', () => {
  const mockLanguages: Languages = {
    supported: [
      { code: 'en', label: 'English' },
      { code: 'fr', label: 'Français' },
      { code: 'es', label: 'Español' },
    ],
    default: 'en',
    translations: {
      en: { welcome: 'Welcome', only_en: 'Only English' },
      fr: { welcome: 'Bienvenue' },
      es: { welcome: 'Bienvenido' },
    },
  }

  test('should collect translations from all languages', () => {
    const result = collectTranslationsForKey('welcome', mockLanguages)
    expect(result).toEqual({
      en: 'Welcome',
      fr: 'Bienvenue',
      es: 'Bienvenido',
    })
  })

  test('should return only languages that have the key', () => {
    const result = collectTranslationsForKey('only_en', mockLanguages)
    expect(result).toEqual({ en: 'Only English' })
  })

  test('should return undefined when key not found in any language', () => {
    const result = collectTranslationsForKey('nonexistent', mockLanguages)
    expect(result).toBeUndefined()
  })

  test('should return undefined when no languages configured', () => {
    const result = collectTranslationsForKey('welcome', undefined)
    expect(result).toBeUndefined()
  })

  test('should return undefined when no translations object', () => {
    const noTranslations: Languages = {
      supported: [{ code: 'en', label: 'English' }],
      default: 'en',
    }
    const result = collectTranslationsForKey('welcome', noTranslations)
    expect(result).toBeUndefined()
  })
})

describe('resolveInterpreterString', () => {
  const key = 'datatable.newRecord'

  test('returns the built-in English default for an en-US app with no translations', () => {
    expect(resolveInterpreterString(key, 'en-US', undefined)).toBe('New record')
  })

  test('returns the built-in French string for a fr-FR app (base-code fallback)', () => {
    expect(resolveInterpreterString(key, 'fr-FR', undefined)).toBe('Nouvel enregistrement')
  })

  test('defaults to English when no language is provided', () => {
    expect(resolveInterpreterString(key, undefined, undefined)).toBe('New record')
  })

  test('an author translation overrides the built-in string', () => {
    const languages: Languages = {
      default: 'en',
      supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
      translations: { en: { 'datatable.newRecord': 'Add contact' } },
    }
    expect(resolveInterpreterString(key, 'en-US', languages)).toBe('Add contact')
  })

  test('falls back to the built-in string when the author omits the key for the active language', () => {
    const languages: Languages = {
      default: 'fr',
      supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
      translations: { fr: { 'some.other.key': 'Autre' } },
    }
    expect(resolveInterpreterString(key, 'fr-FR', languages)).toBe('Nouvel enregistrement')
  })

  test('an author string for another language does not beat the built-in string for the page language', () => {
    const languages: Languages = {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
      translations: { en: { [key]: 'Add contact' }, fr: {} },
    }
    expect(resolveInterpreterString(key, 'en-US', languages)).toBe('Add contact')
    expect(resolveInterpreterString(key, 'fr-FR', languages)).toBe('Nouvel enregistrement')
  })

  test('an author string for the active language beats the built-in string', () => {
    const languages: Languages = {
      default: 'en',
      supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
      translations: { fr: { [key]: 'Ajouter un contact' } },
    }
    expect(resolveInterpreterString(key, 'fr-FR', languages)).toBe('Ajouter un contact')
  })

  test('a language with no built-in string takes the author fallback before English', () => {
    const languages: Languages = {
      default: 'fr',
      supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
      translations: { fr: { [key]: 'Ajouter un contact' } },
    }
    expect(resolveInterpreterString(key, 'de-DE', languages)).toBe('Ajouter un contact')
    expect(resolveInterpreterString(key, 'de-DE', undefined)).toBe('New record')
  })

  test('returns the key itself for a string with no catalog entry', () => {
    expect(resolveInterpreterString('unknown.key', 'en-US', undefined)).toBe('unknown.key')
  })

  // Every interpreter-supplied control label comes from the catalog: a
  // hard-coded literal would be served to apps of any language.
  describe.each([
    ['datatable.save', 'Save', 'Enregistrer'],
    ['datatable.cancel', 'Cancel', 'Annuler'],
    ['recordDrawer.title', 'Record details', "Détail de l'enregistrement"],
    ['recordDrawer.save', 'Save', 'Enregistrer'],
    ['recordDrawer.close', 'Close', 'Fermer'],
  ])('%s', (controlKey, english, french) => {
    test('resolves English by default and French for a French app', () => {
      expect(resolveInterpreterString(controlKey, 'en-US', undefined)).toBe(english)
      expect(resolveInterpreterString(controlKey, undefined, undefined)).toBe(english)
      expect(resolveInterpreterString(controlKey, 'fr-FR', undefined)).toBe(french)
    })

    test('an author translation still overrides the built-in string', () => {
      const languages: Languages = {
        default: 'en',
        supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
        translations: { en: { [controlKey]: 'Author wins' } },
      }
      expect(resolveInterpreterString(controlKey, 'en-US', languages)).toBe('Author wins')
    })
  })
})

describe('resolveInterpreterStringOverrides', () => {
  test('returns undefined for an English page with no author overrides', () => {
    expect(resolveInterpreterStringOverrides(['datatable.'], 'en-US', undefined)).toBeUndefined()
    expect(resolveInterpreterStringOverrides(['datatable.'], undefined, undefined)).toBeUndefined()
  })

  test('returns only the keys under the requested prefixes', () => {
    const strings = resolveInterpreterStringOverrides(['list.'], 'fr-FR', undefined)
    expect(strings).toEqual({
      'list.loading': 'Chargement de la liste…',
      'list.loadFailed': 'Impossible de charger la liste : {error}',
      'list.missing': 'Il manque la configuration requise {setting} à cette liste.',
      'list.loadMore': 'Charger plus',
      'list.loaded': '{loaded} sur {total} chargés',
      'list.nextPage': 'Suivant',
      'list.noGroupValue': 'Sans valeur',
      'list.page': 'Page {page} sur {pages}',
      'list.previousPage': 'Précédent',
    })
  })

  test('omits a French string identical to the English default', () => {
    const strings = resolveInterpreterStringOverrides(['datatable.pagination.'], 'fr', undefined)
    expect(strings?.['datatable.pagination.page']).toBe('Page {page} sur {count}')
    expect(strings).not.toHaveProperty('datatable.pagination.pageSize')
  })

  test('carries an author override on an English page', () => {
    const languages: Languages = {
      supported: [{ code: 'en', label: 'English' }],
      default: 'en',
      translations: { en: { 'sovrium.datatable.columns': 'Fields' } },
    }
    expect(resolveInterpreterStringOverrides(['datatable.'], 'en-US', languages)).toEqual({
      'datatable.columns': 'Fields',
    })
  })
})

/** An English app whose author writes `translations` under `en`. */
const english = (translations: Record<string, string>): Languages => ({
  default: 'en',
  supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
  translations: { en: translations },
})

describe('resolveInterpreterString — the reserved sovrium. prefix', () => {
  test('an author overrides an engine string under sovrium.<key>', () => {
    expect(
      resolveInterpreterString('form.submit', 'en-US', english({ 'sovrium.form.submit': 'Send' }))
    ).toBe('Send')
  })

  test("a bare key that is not a legacy one is the author's own and renames nothing", () => {
    expect(
      resolveInterpreterString('form.submit', 'en-US', english({ 'form.submit': 'Book a call' }))
    ).toBe('Submit')
    expect(
      resolveInterpreterStringOverrides(
        ['form.'],
        'en-US',
        english({ 'form.submit': 'Book a call' })
      )
    ).toBeUndefined()
  })

  test('a legacy key is still read under its bare name', () => {
    expect(
      resolveInterpreterString(
        'confirmGate.cancel',
        'en-US',
        english({ 'confirmGate.cancel': 'Keep it' })
      )
    ).toBe('Keep it')
  })

  test('the prefixed spelling of a legacy key wins over its bare name', () => {
    const languages = english({
      'sovrium.datatable.newRecord': 'Add client',
      'datatable.newRecord': 'Add contact',
    })
    expect(resolveInterpreterString('datatable.newRecord', 'en-US', languages)).toBe('Add client')
  })

  test('a bare legacy key in the active language beats a prefixed one in the fallback language', () => {
    const languages: Languages = {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'de', locale: 'de-DE', label: 'Deutsch', direction: 'ltr' },
      ],
      translations: {
        en: { 'sovrium.datatable.newRecord': 'Add client' },
        de: { 'datatable.newRecord': 'Neuer Kunde' },
      },
    }
    expect(resolveInterpreterString('datatable.newRecord', 'de-DE', languages)).toBe('Neuer Kunde')
  })

  test('a language with no built-in string takes the prefixed author fallback', () => {
    const languages: Languages = {
      default: 'fr',
      supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
      translations: { fr: { 'sovrium.form.submit': 'Valider' } },
    }
    // Welsh: a language the engine ships no word in, a form's own words included.
    expect(resolveInterpreterString('form.submit', 'cy-GB', languages)).toBe('Valider')
  })

  test('the new keys resolve English and French', () => {
    expect(resolveInterpreterString('form.clear', 'fr-FR', undefined)).toBe('Effacer')
    expect(resolveInterpreterString('form.clearNamed', 'en-US', undefined)).toBe('Clear {label}')
    expect(resolveInterpreterString('commandPalette.createTitle', 'fr', undefined)).toBe(
      'Nouvel enregistrement dans {table}'
    )
    expect(resolveInterpreterString('commandPalette.create', 'fr', undefined)).toBe('Créer')
    expect(resolveInterpreterString('commandPalette.cancel', 'en', undefined)).toBe('Cancel')
  })
})

describe('readerLanguageTranslator', () => {
  const languages = {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'table.visits.many': 'Site visits' },
      fr: { 'table.visits.many': 'Visites' },
    },
  } as unknown as Parameters<typeof readerLanguageTranslator>[0]

  test('reads a key in the reader’s language when the app declares it', () => {
    expect(readerLanguageTranslator(languages, 'fr')('$t:table.visits.many')).toBe('Visites')
  })

  test('falls back to the default language for an undeclared or absent language', () => {
    expect(readerLanguageTranslator(languages, 'de')('$t:table.visits.many')).toBe('Site visits')
    expect(readerLanguageTranslator(languages, undefined)('$t:table.visits.many')).toBe(
      'Site visits'
    )
  })
})

describe('consoleLabelTranslators', () => {
  const languages = {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'quotes.amount': 'Net total' },
      fr: { 'quotes.amount': 'Montant HT' },
    },
  } as unknown as Parameters<typeof consoleLabelTranslators>[0]

  test('translates into the reader’s language for display', () => {
    expect(consoleLabelTranslators(languages, 'fr').translate('$t:quotes.amount')).toBe(
      'Montant HT'
    )
  })

  test('holds one translator per declared language, in declaration order', () => {
    const { labelsIn } = consoleLabelTranslators(languages, 'fr')
    expect(labelsIn.map((translate) => translate('$t:quotes.amount'))).toEqual([
      'Net total',
      'Montant HT',
    ])
  })

  test('holds none for an app declaring no languages', () => {
    expect(consoleLabelTranslators(undefined, 'en').labelsIn).toEqual([])
  })
})

const app = (overrides: Readonly<Record<string, string>> = {}): Languages => ({
  default: 'fr',
  fallback: 'fr',
  supported: [
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    { code: 'de', locale: 'de-DE', label: 'Deutsch', direction: 'ltr' },
    { code: 'cy', locale: 'cy-GB', label: 'Cymraeg', direction: 'ltr' },
  ],
  translations: { de: overrides, cy: {}, fr: {} },
})

describe('resolveInterpreterString, a form word in a language the engine ships', () => {
  test('reads the shipped word of the page language, a regional tag included', () => {
    expect(resolveInterpreterString('form.submit', 'de-DE', app())).toBe('Absenden')
    expect(resolveInterpreterString('form.next', 'nb-NO', undefined)).toBe('Neste')
  })

  test('lets an override in that language win over the shipped word', () => {
    const languages = app({ 'sovrium.form.next': 'Fortfahren' })
    expect(resolveInterpreterString('form.next', 'de', languages)).toBe('Fortfahren')
    expect(resolveInterpreterString('form.previous', 'de', languages)).toBe('Zurück')
  })

  test('falls back word by word to the fallback language, not straight to English', () => {
    expect(resolveInterpreterString('form.submit', 'cy', app())).toBe('Envoyer')
  })

  test('keeps a word that is not a form word in English for a language French does not ship', () => {
    expect(resolveInterpreterString('datatable.save', 'de', app())).toBe('Save')
  })
})
