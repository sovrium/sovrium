/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import {
  CrossOriginSchema,
  ExternalScriptSchema,
  ExternalScriptsSchema,
  FeatureConfigSchema,
  FeatureValueSchema,
  FeaturesSchema,
  InlineScriptSchema,
  InlineScriptsSchema,
  ScriptPositionSchema,
  ScriptsSchema,
} from './scripts'

// ---------------------------------------------------------------------------
// FeatureConfigSchema
// ---------------------------------------------------------------------------

describe('FeatureConfigSchema', () => {
  test('should accept feature config with enabled only', () => {
    const featureConfig = { enabled: true }
    const result = Schema.decodeSync(FeatureConfigSchema)(featureConfig)
    expect(result.enabled).toBe(true)
  })

  test('should accept feature config with config only', () => {
    const featureConfig = {
      config: { duration: 300, easing: 'ease-in-out' },
    }
    const result = Schema.decodeSync(FeatureConfigSchema)(featureConfig)
    expect(result.config?.duration).toBe(300)
    expect(result.config?.easing).toBe('ease-in-out')
  })

  test('should accept feature config with both enabled and config', () => {
    const featureConfig = {
      enabled: true,
      config: { provider: 'intercom', appId: 'abc123' },
    }
    const result = Schema.decodeSync(FeatureConfigSchema)(featureConfig)
    expect(result.enabled).toBe(true)
    expect(result.config?.provider).toBe('intercom')
    expect(result.config?.appId).toBe('abc123')
  })

  test('should accept empty feature config', () => {
    const result = Schema.decodeSync(FeatureConfigSchema)({})
    expect(result).toEqual({})
  })
})

// ---------------------------------------------------------------------------
// FeatureValueSchema
// ---------------------------------------------------------------------------

describe('FeatureValueSchema', () => {
  test('should accept boolean true', () => {
    const result = Schema.decodeSync(FeatureValueSchema)(true)
    expect(result).toBe(true)
  })

  test('should accept boolean false', () => {
    const result = Schema.decodeSync(FeatureValueSchema)(false)
    expect(result).toBe(false)
  })

  test('should accept feature config object', () => {
    const featureValue = {
      enabled: true,
      config: { duration: 300, easing: 'ease-in-out' },
    }
    const result = Schema.decodeSync(FeatureValueSchema)(featureValue)
    expect(result).toEqual(featureValue)
  })
})

// ---------------------------------------------------------------------------
// FeaturesSchema
// ---------------------------------------------------------------------------

describe('FeaturesSchema', () => {
  test('should accept feature with boolean value true', () => {
    const result = Schema.decodeSync(FeaturesSchema)({ darkMode: true })
    expect(result.darkMode).toBe(true)
  })

  test('should accept feature with boolean value false', () => {
    const result = Schema.decodeSync(FeaturesSchema)({ cookieConsent: false })
    expect(result.cookieConsent).toBe(false)
  })

  test('should accept feature with object config', () => {
    const features = {
      animations: {
        enabled: true,
        config: { duration: 300, easing: 'ease-in-out' },
      },
    }
    const result = Schema.decodeSync(FeaturesSchema)(features)
    expect(typeof result.animations).toBe('object')
    if (typeof result.animations === 'object' && result.animations !== null) {
      expect(result.animations.enabled).toBe(true)
      expect(result.animations.config?.duration).toBe(300)
      expect(result.animations.config?.easing).toBe('ease-in-out')
    }
  })

  test('should accept feature config with enabled property', () => {
    const features = { liveChat: { enabled: true } }
    const result = Schema.decodeSync(FeaturesSchema)(features)
    expect(typeof result.liveChat).toBe('object')
    if (typeof result.liveChat === 'object' && result.liveChat !== null) {
      expect(result.liveChat.enabled).toBe(true)
    }
  })

  test('should accept feature config with nested config object', () => {
    const features = {
      liveChat: {
        enabled: true,
        config: { provider: 'intercom', appId: 'abc123' },
      },
    }
    const result = Schema.decodeSync(FeaturesSchema)(features)
    expect(typeof result.liveChat).toBe('object')
    if (typeof result.liveChat === 'object' && result.liveChat !== null) {
      expect(result.liveChat.config?.provider).toBe('intercom')
      expect(result.liveChat.config?.appId).toBe('abc123')
    }
  })

  test('should accept features with camelCase naming', () => {
    const features = { darkMode: true, liveChat: true, cookieConsent: false }
    const result = Schema.decodeSync(FeaturesSchema)(features)
    expect(result.darkMode).toBe(true)
    expect(result.liveChat).toBe(true)
    expect(result.cookieConsent).toBe(false)
  })

  test('should accept features with both simple and complex definitions', () => {
    const features = {
      darkMode: true,
      animations: { enabled: true, config: { duration: 300 } },
    }
    const result = Schema.decodeSync(FeaturesSchema)(features)
    expect(result.darkMode).toBe(true)
    expect(typeof result.animations).toBe('object')
    if (typeof result.animations === 'object' && result.animations !== null) {
      expect(result.animations.enabled).toBe(true)
      expect(result.animations.config?.duration).toBe(300)
    }
  })

  test('should accept feature config with flexible custom properties', () => {
    const features = {
      analytics: {
        enabled: true,
        config: {
          trackingId: 'G-XXXXX',
          anonymizeIp: true,
          cookieDomain: 'example.com',
        },
      },
    }
    const result = Schema.decodeSync(FeaturesSchema)(features)
    expect(typeof result.analytics).toBe('object')
    if (typeof result.analytics === 'object' && result.analytics !== null) {
      expect(result.analytics.config?.trackingId).toBe('G-XXXXX')
      expect(result.analytics.config?.anonymizeIp).toBe(true)
      expect(result.analytics.config?.cookieDomain).toBe('example.com')
    }
  })

  test('should accept common feature flags', () => {
    const features = {
      darkMode: true,
      animations: true,
      cookieConsent: false,
      liveChat: {
        enabled: true,
        config: { provider: 'intercom', appId: 'abc123' },
      },
    }
    const result = Schema.decodeSync(FeaturesSchema)(features)
    expect(result.darkMode).toBe(true)
    expect(result.animations).toBe(true)
    expect(result.cookieConsent).toBe(false)
    expect(typeof result.liveChat).toBe('object')
    if (typeof result.liveChat === 'object' && result.liveChat !== null) {
      expect(result.liveChat.enabled).toBe(true)
    }
  })

  test('should refuse a feature with an invalid name, naming the rule', () => {
    const features = { validName: true, '1invalidName': true }
    expect(() => Schema.decodeSync(FeaturesSchema)(features)).toThrow(
      /Feature name must be camelCase starting with a letter/
    )
    expect(Schema.decodeSync(FeaturesSchema)({ validName: true }).validName).toBe(true)
  })

  test('should accept empty features object', () => {
    const result = Schema.decodeSync(FeaturesSchema)({})
    expect(result).toEqual({})
  })
})

// ---------------------------------------------------------------------------
// CrossOriginSchema
// ---------------------------------------------------------------------------

describe('CrossOriginSchema', () => {
  test('should accept anonymous', () => {
    const result = Schema.decodeSync(CrossOriginSchema)('anonymous')
    expect(result).toBe('anonymous')
  })

  test('should accept use-credentials', () => {
    const result = Schema.decodeSync(CrossOriginSchema)('use-credentials')
    expect(result).toBe('use-credentials')
  })

  test('should reject invalid CORS setting', () => {
    expect(() => Schema.decodeUnknownSync(CrossOriginSchema)('invalid')).toThrow()
  })
})

// ---------------------------------------------------------------------------
// ScriptPositionSchema
// ---------------------------------------------------------------------------

describe('ScriptPositionSchema', () => {
  test('should accept position head', () => {
    const result = Schema.decodeSync(ScriptPositionSchema)('head')
    expect(result).toBe('head')
  })

  test('should accept position body-start', () => {
    const result = Schema.decodeSync(ScriptPositionSchema)('body-start')
    expect(result).toBe('body-start')
  })

  test('should accept position body-end', () => {
    const result = Schema.decodeSync(ScriptPositionSchema)('body-end')
    expect(result).toBe('body-end')
  })

  test('should reject invalid position', () => {
    expect(() => Schema.decodeUnknownSync(ScriptPositionSchema)('invalid')).toThrow()
  })
})

// ---------------------------------------------------------------------------
// ExternalScriptSchema
// ---------------------------------------------------------------------------

describe('ExternalScriptSchema', () => {
  test('accepts the purpose the script is held back for, and refuses a non-id', () => {
    const result = Schema.decodeSync(ExternalScriptSchema)({
      src: 'https://chat.example.com/widget.js',
      consent: 'support-chat',
    })
    expect(result.consent).toBe('support-chat')
    expect(() =>
      Schema.decodeSync(ExternalScriptSchema)({
        src: 'https://chat.example.com/widget.js',
        consent: 'Support chat',
      })
    ).toThrow()
  })

  test('should accept external script with src URL', () => {
    const externalScript = { src: 'https://unpkg.com/alpinejs@3.x.x/dist/cdn.min.js' }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.src).toBe('https://unpkg.com/alpinejs@3.x.x/dist/cdn.min.js')
  })

  test('should accept external script with async true', () => {
    const externalScript = {
      src: 'https://cdn.jsdelivr.net/npm/chart.js',
      async: true,
    }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.async).toBe(true)
  })

  test('should accept external script with defer true', () => {
    const externalScript = {
      src: 'https://unpkg.com/alpinejs@3.x.x/dist/cdn.min.js',
      defer: true,
    }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.defer).toBe(true)
  })

  test('should accept external script as ES module', () => {
    const externalScript = { src: './js/app.js', module: true }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.module).toBe(true)
  })

  test('should accept external script with integrity hash', () => {
    const externalScript = {
      src: 'https://cdn.example.com/lib.js',
      integrity: 'sha384-abc123...',
    }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.integrity).toBe('sha384-abc123...')
  })

  test('should accept external script with crossorigin anonymous', () => {
    const externalScript = {
      src: 'https://cdn.example.com/lib.js',
      crossorigin: 'anonymous' as const,
    }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.crossorigin).toBe('anonymous')
  })

  test('should accept external script with crossorigin use-credentials', () => {
    const externalScript = {
      src: 'https://cdn.example.com/lib.js',
      crossorigin: 'use-credentials' as const,
    }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.crossorigin).toBe('use-credentials')
  })

  test('should accept external script with position head', () => {
    const externalScript = {
      src: 'https://unpkg.com/alpinejs@3.x.x/dist/cdn.min.js',
      defer: true,
      position: 'head' as const,
    }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.position).toBe('head')
  })

  test('should accept external script with position body-end', () => {
    const externalScript = {
      src: './js/app.js',
      module: true,
      position: 'body-end' as const,
    }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.position).toBe('body-end')
  })

  test('should accept external script with position body-start', () => {
    const externalScript = {
      src: 'https://cdn.example.com/lib.js',
      position: 'body-start' as const,
    }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.position).toBe('body-start')
  })

  test('should accept external script with relative src', () => {
    const externalScript = {
      src: './js/app.js',
      module: true,
      position: 'body-end' as const,
    }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.src).toBe('./js/app.js')
  })

  test('should accept external script with required src only', () => {
    const externalScript = { src: 'https://cdn.example.com/lib.js' }
    const result = Schema.decodeSync(ExternalScriptSchema)(externalScript)
    expect(result.src).toBe('https://cdn.example.com/lib.js')
    expect(result.async).toBeUndefined()
    expect(result.defer).toBeUndefined()
  })

  test('should reject external script without required src', () => {
    const externalScript = { async: true }
    expect(() => Schema.decodeUnknownSync(ExternalScriptSchema)(externalScript)).toThrow()
  })
})

// ---------------------------------------------------------------------------
// ExternalScriptsSchema
// ---------------------------------------------------------------------------

describe('ExternalScriptsSchema', () => {
  test('should accept array with multiple external scripts', () => {
    const externalScripts = [
      {
        src: 'https://unpkg.com/alpinejs@3.x.x/dist/cdn.min.js',
        defer: true,
        position: 'head' as const,
      },
      { src: 'https://cdn.jsdelivr.net/npm/chart.js', async: true },
      { src: './js/app.js', module: true, position: 'body-end' as const },
    ]
    const result = Schema.decodeSync(ExternalScriptsSchema)(externalScripts)
    expect(result.length).toBe(3)
    expect(result[0]?.src).toBe('https://unpkg.com/alpinejs@3.x.x/dist/cdn.min.js')
    expect(result[1]?.src).toBe('https://cdn.jsdelivr.net/npm/chart.js')
    expect(result[2]?.src).toBe('./js/app.js')
  })

  test('should accept empty external scripts array', () => {
    const result = Schema.decodeSync(ExternalScriptsSchema)([])
    expect(result).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// InlineScriptSchema
// ---------------------------------------------------------------------------

describe('InlineScriptSchema', () => {
  test('accepts the purpose the snippet is held back for', () => {
    const result = Schema.decodeSync(InlineScriptSchema)({
      code: 'window.chatReady = true;',
      consent: 'support-chat',
    })
    expect(result.consent).toBe('support-chat')
  })

  test('should accept inline script with code', () => {
    const inlineScript = { code: "console.log('Page loaded');" }
    const result = Schema.decodeSync(InlineScriptSchema)(inlineScript)
    expect(result.code).toBe("console.log('Page loaded');")
  })

  test('should accept inline script with position body-end', () => {
    const inlineScript = {
      code: "console.log('Page loaded');",
      position: 'body-end' as const,
    }
    const result = Schema.decodeSync(InlineScriptSchema)(inlineScript)
    expect(result.position).toBe('body-end')
  })

  test('should accept inline script with position head', () => {
    const inlineScript = {
      code: "window.config = { apiUrl: 'https://api.example.com' };",
      position: 'head' as const,
    }
    const result = Schema.decodeSync(InlineScriptSchema)(inlineScript)
    expect(result.position).toBe('head')
  })

  test('should accept inline script with position body-start', () => {
    const inlineScript = {
      code: "console.log('Body starting');",
      position: 'body-start' as const,
    }
    const result = Schema.decodeSync(InlineScriptSchema)(inlineScript)
    expect(result.position).toBe('body-start')
  })

  test('should accept inline script with async true', () => {
    const inlineScript = { code: 'await fetch("/api/data");', async: true }
    const result = Schema.decodeSync(InlineScriptSchema)(inlineScript)
    expect(result.async).toBe(true)
  })

  test('should accept inline script setting window config', () => {
    const inlineScript = {
      code: "window.config = { apiUrl: 'https://api.example.com' };",
      position: 'head' as const,
    }
    const result = Schema.decodeSync(InlineScriptSchema)(inlineScript)
    expect(result.code).toBe("window.config = { apiUrl: 'https://api.example.com' };")
  })

  test('should accept inline script with required code only', () => {
    const inlineScript = { code: "console.log('Hello');" }
    const result = Schema.decodeSync(InlineScriptSchema)(inlineScript)
    expect(result.code).toBe("console.log('Hello');")
    expect(result.position).toBeUndefined()
    expect(result.async).toBeUndefined()
  })

  test('should reject inline script without required code', () => {
    const inlineScript = { position: 'body-end' }
    expect(() => Schema.decodeUnknownSync(InlineScriptSchema)(inlineScript)).toThrow()
  })
})

// ---------------------------------------------------------------------------
// InlineScriptsSchema
// ---------------------------------------------------------------------------

describe('InlineScriptsSchema', () => {
  test('should accept array with multiple inline scripts', () => {
    const inlineScripts = [
      { code: "console.log('Page loaded');", position: 'body-end' as const },
      {
        code: "window.config = { apiUrl: 'https://api.example.com' };",
        position: 'head' as const,
      },
    ]
    const result = Schema.decodeSync(InlineScriptsSchema)(inlineScripts)
    expect(result.length).toBe(2)
    expect(result[0]?.code).toBe("console.log('Page loaded');")
    expect(result[1]?.code).toBe("window.config = { apiUrl: 'https://api.example.com' };")
  })

  test('should accept inline scripts for analytics tracking', () => {
    const inlineScripts = [
      {
        code: 'window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);}',
        position: 'head' as const,
      },
    ]
    const result = Schema.decodeSync(InlineScriptsSchema)(inlineScripts)
    expect(result[0]?.code).toContain('gtag')
  })

  test('should accept inline scripts with different positions', () => {
    const inlineScripts = [
      { code: "console.log('head');", position: 'head' as const },
      { code: "console.log('body-start');", position: 'body-start' as const },
      { code: "console.log('body-end');", position: 'body-end' as const },
    ]
    const result = Schema.decodeSync(InlineScriptsSchema)(inlineScripts)
    expect(result[0]?.position).toBe('head')
    expect(result[1]?.position).toBe('body-start')
    expect(result[2]?.position).toBe('body-end')
  })

  test('should accept empty inline scripts array', () => {
    const result = Schema.decodeSync(InlineScriptsSchema)([])
    expect(result).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// ScriptsSchema
// ---------------------------------------------------------------------------

describe('ScriptsSchema', () => {
  test('should accept scripts with all 4 properties', () => {
    const scripts = {
      features: { darkMode: true },
      externalScripts: [{ src: 'https://cdn.example.com/lib.js', async: true }],
      inlineScripts: [{ code: "console.log('ready');" }],
      config: { apiUrl: 'https://api.example.com' },
    }
    const result = Schema.decodeSync(ScriptsSchema)(scripts)
    expect(result.features?.darkMode).toBe(true)
    expect(result.externalScripts?.[0]?.src).toBe('https://cdn.example.com/lib.js')
    expect(result.inlineScripts?.[0]?.code).toBe("console.log('ready');")
    expect(result.config?.apiUrl).toBe('https://api.example.com')
  })

  test('should accept scripts with features only', () => {
    const scripts = {
      features: { darkMode: true, animations: true, analytics: false },
    }
    const result = Schema.decodeSync(ScriptsSchema)(scripts)
    expect(result.features?.darkMode).toBe(true)
    expect(result.features?.animations).toBe(true)
    expect(result.features?.analytics).toBe(false)
  })

  test('should accept scripts with externalScripts only', () => {
    const scripts = {
      externalScripts: [
        {
          src: 'https://cdn.jsdelivr.net/npm/alpinejs@3/dist/cdn.min.js',
          async: true,
          defer: true,
        },
      ],
    }
    const result = Schema.decodeSync(ScriptsSchema)(scripts)
    expect(result.externalScripts?.[0]?.src).toBe(
      'https://cdn.jsdelivr.net/npm/alpinejs@3/dist/cdn.min.js'
    )
    expect(result.externalScripts?.[0]?.async).toBe(true)
  })

  test('should accept scripts with inlineScripts only', () => {
    const scripts = {
      inlineScripts: [{ code: 'window.APP_CONFIG = { ready: true };' }],
    }
    const result = Schema.decodeSync(ScriptsSchema)(scripts)
    expect(result.inlineScripts?.[0]?.code).toBe('window.APP_CONFIG = { ready: true };')
  })

  test('should accept scripts with config only', () => {
    const scripts = {
      config: { apiUrl: 'https://api.example.com', environment: 'production' },
    }
    const result = Schema.decodeSync(ScriptsSchema)(scripts)
    expect(result.config?.apiUrl).toBe('https://api.example.com')
    expect(result.config?.environment).toBe('production')
  })

  test('should accept empty scripts configuration', () => {
    const result = Schema.decodeSync(ScriptsSchema)({})
    expect(result).toEqual({})
  })

  test('should accept scripts combining features and config', () => {
    const scripts = {
      features: {
        analytics: true,
        chatWidget: true,
        darkMode: true,
        errorTracking: true,
      },
      config: {
        googleAnalyticsId: 'G-XXXXXXXXXX',
        intercomAppId: 'abc123',
        sentryDsn: 'https://key@sentry.io/project',
        defaultTheme: 'dark',
      },
    }
    const result = Schema.decodeSync(ScriptsSchema)(scripts)
    expect(result.features?.analytics).toBe(true)
    expect(result.config?.googleAnalyticsId).toBe('G-XXXXXXXXXX')
  })

  test('should accept scripts with features, externalScripts, and inlineScripts', () => {
    const scripts = {
      features: { analytics: true },
      externalScripts: [
        {
          src: 'https://www.googletagmanager.com/gtag/js?id=G-XXXXXXXXXX',
          async: true,
        },
      ],
      inlineScripts: [
        {
          code: "window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', 'G-XXXXXXXXXX');",
        },
      ],
    }
    const result = Schema.decodeSync(ScriptsSchema)(scripts)
    expect(result.features?.analytics).toBe(true)
    expect(result.externalScripts?.[0]?.src).toContain('googletagmanager')
    expect(result.inlineScripts?.[0]?.code).toContain('gtag')
  })

  test('should accept config with flexible additionalProperties', () => {
    const scripts = {
      config: {
        mapboxToken: 'pk.eyJ1...',
        stripePublishableKey: 'pk_live_...',
        googleMapsApiKey: 'AIza...',
        recaptchaSiteKey: '6Lf...',
        posthogApiKey: 'phc_...',
        intercomAppId: 'abc123',
        customDomain: 'app.example.com',
        maxUploadSize: 10_485_760,
        allowedFileTypes: ['.jpg', '.png', '.pdf'],
      },
    }
    const result = Schema.decodeSync(ScriptsSchema)(scripts)
    expect(result.config?.mapboxToken).toBe('pk.eyJ1...')
    expect(result.config?.stripePublishableKey).toBe('pk_live_...')
    expect(result.config?.maxUploadSize).toBe(10_485_760)
    expect(result.config?.allowedFileTypes).toEqual(['.jpg', '.png', '.pdf'])
  })

  test('should accept scripts with complex feature configurations', () => {
    const scripts = {
      features: {
        darkMode: true,
        animations: {
          enabled: true,
          config: { duration: 300, easing: 'ease-in-out' },
        },
        analytics: false,
        liveChat: {
          enabled: true,
          config: { provider: 'intercom', appId: 'abc123' },
        },
      },
    }
    const result = Schema.decodeSync(ScriptsSchema)(scripts)
    expect(result.features?.darkMode).toBe(true)
    expect(typeof result.features?.animations).toBe('object')
    if (
      result.features?.animations &&
      typeof result.features.animations === 'object' &&
      result.features.animations !== null
    ) {
      expect(result.features.animations.enabled).toBe(true)
      expect(result.features.animations.config?.duration).toBe(300)
    }
    expect(typeof result.features?.liveChat).toBe('object')
    if (
      result.features?.liveChat &&
      typeof result.features.liveChat === 'object' &&
      result.features.liveChat !== null
    ) {
      expect(result.features.liveChat.config?.provider).toBe('intercom')
    }
  })
})
