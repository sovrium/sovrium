/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  getSupportedLanguageCodes,
  extractLanguageFromPath,
  detectLanguageIfEnabled,
  findDeclaredDirection,
  findDeclaredLanguage,
  findDeclaredLanguageCode,
  requestLanguage,
  resolvePreferredLanguage,
  servedPageLanguage,
  validateLanguageSubdirectory,
} from './language-detection'
import type { App } from '@/domain/models/app'
import type { Languages } from '@/domain/models/app/languages/language'

describe('requestLanguage', () => {
  const app = {
    name: 'shop',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
      ],
    },
  } as unknown as App
  const asked = (path: string, preferred?: string, acceptLanguage?: string) =>
    requestLanguage(app, { path, preferred, acceptLanguage })

  test('the address decides, whatever the reader chose or her browser says', () => {
    expect(asked('/fr/orders', 'en', 'en-US')).toBe('fr')
  })

  test('a bare address takes the reader’s choice before her browser’s language', () => {
    expect(asked('/orders', 'fr', 'en-US')).toBe('fr-FR')
    expect(asked('/orders', undefined, 'fr-FR,fr;q=0.9')).toBe('fr')
  })

  test('a choice the app does not declare is no choice, and nothing leaves the default', () => {
    expect(asked('/orders', 'es', 'fr')).toBe('fr')
    expect(asked('/orders')).toBeUndefined()
  })
})

describe('Language Detection', () => {
  describe('getSupportedLanguageCodes', () => {
    test('returns array of language codes from app', () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'French' },
            { code: 'es', locale: 'es-ES', label: 'Spanish' },
          ] as const,
        },
        pages: [],
      }

      const codes = getSupportedLanguageCodes(app)

      expect(codes).toEqual(['en', 'fr', 'es'])
    })

    test('returns empty array when languages not configured', () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        pages: [],
      }

      const codes = getSupportedLanguageCodes(app)

      expect(codes).toEqual([])
    })

    test('returns array with single language', () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
      }

      const codes = getSupportedLanguageCodes(app)

      expect(codes).toEqual(['en'])
    })
  })

  describe('extractLanguageFromPath', () => {
    const supportedLanguages = ['en', 'fr', 'es']

    test('extracts language from root path with trailing slash', () => {
      const result = extractLanguageFromPath('/fr/', supportedLanguages)

      expect(result).toBe('fr')
    })

    test('extracts language from nested path', () => {
      const result = extractLanguageFromPath('/fr/about', supportedLanguages)

      expect(result).toBe('fr')
    })

    test('extracts language from deep nested path', () => {
      const result = extractLanguageFromPath('/en/products/pricing', supportedLanguages)

      expect(result).toBe('en')
    })

    test('returns undefined for root path', () => {
      const result = extractLanguageFromPath('/', supportedLanguages)

      expect(result).toBeUndefined()
    })

    test('returns undefined for unsupported language code', () => {
      const result = extractLanguageFromPath('/de/', supportedLanguages)

      expect(result).toBeUndefined()
    })

    test('returns undefined for invalid language code format', () => {
      const result = extractLanguageFromPath('/invalid/', supportedLanguages)

      expect(result).toBeUndefined()
    })

    test('returns undefined for path without language code', () => {
      const result = extractLanguageFromPath('/about', supportedLanguages)

      expect(result).toBeUndefined()
    })

    test('handles path without leading slash', () => {
      const result = extractLanguageFromPath('fr/about', supportedLanguages)

      expect(result).toBe('fr')
    })

    test('handles empty path', () => {
      const result = extractLanguageFromPath('', supportedLanguages)

      expect(result).toBeUndefined()
    })

    test('handles path with multiple slashes', () => {
      const result = extractLanguageFromPath('//fr//about//', supportedLanguages)

      expect(result).toBe('fr')
    })

    test('returns undefined for empty supported languages', () => {
      const result = extractLanguageFromPath('/en/', [])

      expect(result).toBeUndefined()
    })

    test('case-sensitive language code matching', () => {
      const result1 = extractLanguageFromPath('/en-us/', supportedLanguages)
      const result2 = extractLanguageFromPath('/EN-US/', supportedLanguages)

      expect(result1).toBeUndefined()
      expect(result2).toBeUndefined()
    })
  })

  describe('detectLanguageIfEnabled', () => {
    const app: App = {
      name: 'Test App',
      description: 'Test',
      languages: {
        default: 'en',
        supported: [
          { code: 'en', locale: 'en-US', label: 'English' },
          { code: 'fr', locale: 'fr-FR', label: 'French' },
          { code: 'es', locale: 'es-ES', label: 'Spanish' },
        ] as const,
      },
      pages: [],
    }

    test('detects language from Accept-Language header when enabled', () => {
      const result = detectLanguageIfEnabled(app, 'fr,fr;q=0.9,en;q=0.8')

      expect(result).toBe('fr')
    })

    test('returns best match from Accept-Language header', () => {
      const result = detectLanguageIfEnabled(app, 'es,es;q=0.9,en;q=0.8')

      expect(result).toBe('es')
    })

    test('returns undefined when browser detection is disabled', () => {
      const appWithDetectionDisabled: App = {
        ...app,
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'French' },
          ] as const,
          detectBrowser: false,
        },
      }

      const result = detectLanguageIfEnabled(appWithDetectionDisabled, 'fr-FR,fr;q=0.9')

      expect(result).toBeUndefined()
    })

    test('returns undefined when header is undefined', () => {
      const result = detectLanguageIfEnabled(app, undefined)

      expect(result).toBeUndefined()
    })

    test('returns undefined when header is empty', () => {
      const result = detectLanguageIfEnabled(app, '')

      expect(result).toBeUndefined()
    })

    test('returns undefined when no supported language matches', () => {
      const result = detectLanguageIfEnabled(app, 'de,de;q=0.9')

      expect(result).toBeUndefined()
    })

    test('detects language when browser detection is explicitly enabled', () => {
      const appWithDetectionEnabled: App = {
        ...app,
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'French' },
          ] as const,
          detectBrowser: true,
        },
      }

      const result = detectLanguageIfEnabled(appWithDetectionEnabled, 'fr-FR,fr;q=0.9')

      expect(result).toBe('fr')
    })

    test('detects language when detectBrowser is not specified (default enabled)', () => {
      const appWithDefaultDetection: App = {
        ...app,
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'French' },
          ] as const,
        },
      }

      const result = detectLanguageIfEnabled(appWithDefaultDetection, 'fr-FR,fr;q=0.9')

      expect(result).toBe('fr')
    })
  })

  describe('validateLanguageSubdirectory', () => {
    const app: App = {
      name: 'Test App',
      description: 'Test',
      languages: {
        default: 'en',
        supported: [
          { code: 'en', locale: 'en-US', label: 'English' },
          { code: 'fr', locale: 'fr-FR', label: 'French' },
          { code: 'es', locale: 'es-ES', label: 'Spanish' },
        ] as const,
      },
      pages: [],
    }

    test('validates and returns language code from subdirectory', () => {
      const result = validateLanguageSubdirectory(app, '/fr/')

      expect(result).toBe('fr')
    })

    test('validates language code from nested path', () => {
      const result = validateLanguageSubdirectory(app, '/fr/about')

      expect(result).toBe('fr')
    })

    test('returns undefined for path without language subdirectory', () => {
      const result = validateLanguageSubdirectory(app, '/products/pricing')

      expect(result).toBeUndefined()
    })

    test('returns undefined for unsupported language', () => {
      const result = validateLanguageSubdirectory(app, '/de-DE/')

      expect(result).toBeUndefined()
    })

    test('returns undefined for root path', () => {
      const result = validateLanguageSubdirectory(app, '/')

      expect(result).toBeUndefined()
    })

    test('validates all supported languages', () => {
      expect(validateLanguageSubdirectory(app, '/en/')).toBe('en')
      expect(validateLanguageSubdirectory(app, '/fr/')).toBe('fr')
      expect(validateLanguageSubdirectory(app, '/es/')).toBe('es')
    })

    test('returns undefined when app has no languages configured', () => {
      const appWithoutLanguages: App = {
        name: 'Test App',
        description: 'Test',
        pages: [],
      }

      const result = validateLanguageSubdirectory(appWithoutLanguages, '/en-US/')

      expect(result).toBeUndefined()
    })
  })

  describe('resolvePreferredLanguage', () => {
    const bilingual: Languages = {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
    }

    test('answers the DECLARED LOCALE for a short code, not the code itself', () => {
      // The locale is what an authored `meta.lang` and `language-switcher.js`
      // both say, so answering `fr` here would make the server disagree with
      // its own client script on every switched page.
      expect(resolvePreferredLanguage(bilingual, 'fr')).toBe('fr-FR')
    })

    test('accepts the locale spelling too', () => {
      expect(resolvePreferredLanguage(bilingual, 'fr-FR')).toBe('fr-FR')
    })

    test('falls back to the short code when the entry declares no locale', () => {
      const noLocale: Languages = {
        default: 'en',
        supported: [{ code: 'en', label: 'English' }],
      }

      expect(resolvePreferredLanguage(noLocale, 'en')).toBe('en')
    })

    test('REFUSES a language this app does not declare', () => {
      // The clamp, and the reason this is a function rather than a cookie read:
      // one browser carries one preference across every app on a host, so an
      // unchecked echo would serve a console `lang="es-ES"` over English.
      expect(resolvePreferredLanguage(bilingual, 'es')).toBeUndefined()
      expect(resolvePreferredLanguage(bilingual, 'es-ES')).toBeUndefined()
    })

    test('REFUSES an arbitrary attacker-supplied value', () => {
      expect(resolvePreferredLanguage(bilingual, '"><script>alert(1)</script>')).toBeUndefined()
    })

    test('always honours a declared remembered choice, matching the client', () => {
      // `language-switcher.js` always writes the cookie; the server always reads it.
      expect(resolvePreferredLanguage(bilingual, 'fr')).toBe('fr-FR')
    })

    test('answers undefined for no cookie and for no languages at all', () => {
      expect(resolvePreferredLanguage(bilingual, undefined)).toBeUndefined()
      expect(resolvePreferredLanguage(bilingual, '')).toBeUndefined()
      expect(resolvePreferredLanguage(undefined, 'fr')).toBeUndefined()
    })
  })

  describe('findDeclaredLanguage', () => {
    const bilingual: Languages = {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
    }

    test('answers the declared locale for either spelling', () => {
      expect(findDeclaredLanguage(bilingual, 'fr')).toBe('fr-FR')
      expect(findDeclaredLanguage(bilingual, 'fr-FR')).toBe('fr-FR')
    })

    test('refuses a language the app does not declare', () => {
      expect(findDeclaredLanguage(bilingual, 'de')).toBeUndefined()
      expect(findDeclaredLanguage(bilingual, 'de-DE')).toBeUndefined()
    })

    test('answers undefined for no value and for no languages at all', () => {
      expect(findDeclaredLanguage(bilingual, undefined)).toBeUndefined()
      expect(findDeclaredLanguage(bilingual, '')).toBeUndefined()
      expect(findDeclaredLanguage(undefined, 'fr')).toBeUndefined()
    })
  })

  describe('findDeclaredLanguageCode', () => {
    const bilingual: Languages = {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
    }

    test('answers the short code for either spelling', () => {
      expect(findDeclaredLanguageCode(bilingual, 'fr')).toBe('fr')
      expect(findDeclaredLanguageCode(bilingual, 'fr-FR')).toBe('fr')
    })

    test('answers the ADDRESS spelling where its sibling answers the DOCUMENT one', () => {
      // The distinction the pair exists for, asserted in one place so that
      // collapsing them is a failing test rather than a silent 404: a redirect
      // target built from the locale reads `/fr-FR/`, and `/{lang}/` routing
      // validates its first segment against `supported[].code`.
      expect(findDeclaredLanguage(bilingual, 'fr-FR')).toBe('fr-FR')
      expect(findDeclaredLanguageCode(bilingual, 'fr-FR')).toBe('fr')
      expect(extractLanguageFromPath('/fr-FR/', ['en', 'fr'])).toBeUndefined()
      expect(extractLanguageFromPath('/fr/', ['en', 'fr'])).toBe('fr')
    })

    test('answers the code itself where the app declares no locale', () => {
      const noLocale: Languages = {
        default: 'en',
        supported: [
          { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
          { code: 'de', label: 'Deutsch', direction: 'ltr' },
        ],
      }

      expect(findDeclaredLanguageCode(noLocale, 'de')).toBe('de')
    })

    test('refuses a language the app does not declare', () => {
      expect(findDeclaredLanguageCode(bilingual, 'de')).toBeUndefined()
      expect(findDeclaredLanguageCode(bilingual, 'de-DE')).toBeUndefined()
    })

    test('answers undefined for no value and for no languages at all', () => {
      expect(findDeclaredLanguageCode(bilingual, undefined)).toBeUndefined()
      expect(findDeclaredLanguageCode(bilingual, '')).toBeUndefined()
      expect(findDeclaredLanguageCode(undefined, 'fr')).toBeUndefined()
    })
  })
  describe('findDeclaredDirection', () => {
    const arEn: Languages = {
      default: 'ar',
      supported: [
        { code: 'ar', locale: 'ar-SA', label: 'العربية', direction: 'rtl' },
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'de', label: 'Deutsch' },
      ],
    }

    test('answers the declared direction for either spelling', () => {
      expect(findDeclaredDirection(arEn, 'ar')).toBe('rtl')
      expect(findDeclaredDirection(arEn, 'ar-SA')).toBe('rtl')
      expect(findDeclaredDirection(arEn, 'en')).toBe('ltr')
      expect(findDeclaredDirection(arEn, 'en-US')).toBe('ltr')
    })

    test('reads left to right where the language declares no direction', () => {
      expect(findDeclaredDirection(arEn, 'de')).toBe('ltr')
    })

    test('reads left to right for an undeclared language, no value, or no languages', () => {
      expect(findDeclaredDirection(arEn, 'he')).toBe('ltr')
      expect(findDeclaredDirection(arEn, undefined)).toBe('ltr')
      expect(findDeclaredDirection(undefined, 'ar')).toBe('ltr')
    })
  })

  describe('servedPageLanguage', () => {
    const frEn = {
      default: 'fr',
      supported: [
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
        { code: 'en', locale: 'en-US', label: 'English' },
      ],
    } as Languages
    const none = { addressed: undefined, pageLang: undefined, detected: undefined }

    test('the address (or remembered choice) outranks meta.lang and the browser', () => {
      expect(
        servedPageLanguage({
          ...none,
          languages: frEn,
          addressed: 'en',
          pageLang: 'fr',
          detected: 'fr',
        })
      ).toBe('en')
    })

    test('meta.lang outranks the browser, which outranks the default', () => {
      expect(servedPageLanguage({ ...none, languages: frEn, pageLang: 'en', detected: 'fr' })).toBe(
        'en'
      )
      expect(servedPageLanguage({ ...none, languages: frEn, detected: 'en' })).toBe('en')
    })

    test('with nothing offered, the default language, else en-US', () => {
      expect(servedPageLanguage({ ...none, languages: frEn })).toBe('fr')
      expect(servedPageLanguage({ ...none, languages: undefined })).toBe('en-US')
    })
  })
})
