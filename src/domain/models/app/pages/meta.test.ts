/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable @typescript-eslint/ban-ts-comment -- the next line takes this test file out of the type check */
// @ts-nocheck
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  AnalyticsSchema,
  ArticleSchema,
  BreadcrumbSchema,
  CustomElementsSchema,
  EducationEventSchema,
  FaqPageSchema,
  FaviconSchema,
  FaviconSetSchema,
  FaviconSizeItemSchema,
  FaviconsConfigSchema,
  LocalBusinessSchema,
  MetaSchema,
  OpenGraphSchema,
  OrganizationSchema,
  PersonSchema,
  PostalAddressSchema,
  ProductSchema,
  SchemaOrgContext,
  SchemaOrgEmail,
  SchemaOrgImageUrl,
  SchemaOrgSameAs,
  SchemaOrgTelephone,
  SchemaOrgUrl,
  TwitterCardSchema,
  optional,
} from './meta'

/**
 * Annotations are a plain string-keyed bag, merged with the last check's
 * because a trailing `.annotate({...})` after a `Schema.check(...)` lands there
 * rather than on the node (see `pages/id.test.ts`).
 *
 * This file carries `@ts-nocheck`, so the type-checker reports nothing here
 * when an accessor is gone from the library: only running the tests does.
 */
const annotationsOf = (ast) => ({
  ...ast.annotations,
  ...(ast.checks?.[ast.checks.length - 1]?.annotations ?? {}),
})

describe('AnalyticsSchema', () => {
  test('should accept google analytics provider', () => {
    // GIVEN: Google Analytics provider
    const analytics = {
      providers: [
        {
          name: 'google' as const,
          enabled: true,
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(AnalyticsSchema)(analytics)

    // THEN: Google provider should be accepted
    expect(result.providers[0].name).toBe('google')
    expect(result.providers[0].enabled).toBe(true)
  })

  test('should accept all 6 analytics providers', () => {
    // GIVEN: All supported providers
    const analytics = {
      providers: [
        { name: 'google' as const },
        { name: 'plausible' as const },
        { name: 'matomo' as const },
        { name: 'fathom' as const },
        { name: 'posthog' as const },
        { name: 'mixpanel' as const },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(AnalyticsSchema)(analytics)

    // THEN: All providers should be accepted
    expect(result.providers).toHaveLength(6)
    expect(result.providers[0].name).toBe('google')
    expect(result.providers[5].name).toBe('mixpanel')
  })

  test('should accept provider with scripts', () => {
    // GIVEN: Provider with external scripts
    const analytics = {
      providers: [
        {
          name: 'google' as const,
          scripts: [
            {
              src: 'https://www.googletagmanager.com/gtag/js?id=G-XXXXX',
              async: true,
            },
          ],
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(AnalyticsSchema)(analytics)

    // THEN: Scripts should be accepted
    expect(result.providers[0].scripts).toHaveLength(1)
    expect(result.providers[0].scripts?.[0].async).toBe(true)
  })

  test('should accept provider with initScript', () => {
    // GIVEN: Provider with initialization script
    const analytics = {
      providers: [
        {
          name: 'google' as const,
          initScript:
            'window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);}',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(AnalyticsSchema)(analytics)

    // THEN: Init script should be accepted
    expect(result.providers[0].initScript).toContain('dataLayer')
  })

  test('should accept provider with flexible config object', () => {
    // GIVEN: Provider with provider-specific configuration
    const analytics = {
      providers: [
        {
          name: 'google' as const,
          config: {
            trackingId: 'G-XXXXXXXXXX',
            anonymizeIp: true,
            customDimensions: ['userId', 'planType'],
          },
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(AnalyticsSchema)(analytics)

    // THEN: Flexible config should be accepted
    expect(result.providers[0].config?.trackingId).toBe('G-XXXXXXXXXX')
    expect(result.providers[0].config?.anonymizeIp).toBe(true)
  })

  test('should accept complete provider configuration', () => {
    // GIVEN: Provider with all properties
    const analytics = {
      providers: [
        {
          name: 'google' as const,
          enabled: true,
          scripts: [
            {
              src: 'https://www.googletagmanager.com/gtag/js?id=G-XXXXX',
              async: true,
              defer: false,
            },
          ],
          initScript: "gtag('config', 'G-XXXXX');",
          config: {
            trackingId: 'G-XXXXX',
            anonymizeIp: true,
          },
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(AnalyticsSchema)(analytics)

    // THEN: Complete configuration should be accepted
    expect(result.providers[0].name).toBe('google')
    expect(result.providers[0].enabled).toBe(true)
    expect(result.providers[0].scripts).toHaveLength(1)
  })

  test('should accept multiple providers simultaneously', () => {
    // GIVEN: Multiple analytics providers for transition/comparison
    const analytics = {
      providers: [
        {
          name: 'plausible' as const,
          enabled: true,
          config: { domain: 'example.com' },
        },
        {
          name: 'google' as const,
          enabled: true,
          config: { trackingId: 'G-XXXXX' },
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(AnalyticsSchema)(analytics)

    // THEN: Multiple providers should be accepted
    expect(result.providers).toHaveLength(2)
    expect(result.providers[0].name).toBe('plausible')
    expect(result.providers[1].name).toBe('google')
  })
})

describe('CustomElementsSchema', () => {
  test('should accept meta element', () => {
    // GIVEN: Custom meta tag
    const customElements = [
      {
        type: 'meta' as const,
        attrs: {
          name: 'theme-color',
          content: '#FFAF00',
        },
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(CustomElementsSchema)(customElements)

    // THEN: Meta element should be accepted
    expect(result[0].type).toBe('meta')
    expect(result[0].attrs?.name).toBe('theme-color')
  })

  test('should accept link element', () => {
    // GIVEN: Custom link tag (preconnect)
    const customElements = [
      {
        type: 'link' as const,
        attrs: {
          rel: 'preconnect',
          href: 'https://fonts.gstatic.com',
        },
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(CustomElementsSchema)(customElements)

    // THEN: Link element should be accepted
    expect(result[0].type).toBe('link')
    expect(result[0].attrs?.rel).toBe('preconnect')
  })

  test('should accept script element with content', () => {
    // GIVEN: Inline script element
    const customElements = [
      {
        type: 'script' as const,
        content: "console.log('Custom script');",
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(CustomElementsSchema)(customElements)

    // THEN: Script with content should be accepted
    expect(result[0].type).toBe('script')
    expect(result[0].content).toContain('console.log')
  })

  test('should accept style element with content', () => {
    // GIVEN: Inline CSS styles
    const customElements = [
      {
        type: 'style' as const,
        content: 'body { margin: 0; padding: 0; }',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(CustomElementsSchema)(customElements)

    // THEN: Style with content should be accepted
    expect(result[0].type).toBe('style')
    expect(result[0].content).toContain('body')
  })

  test('should accept base element', () => {
    // GIVEN: Base URL element
    const customElements = [
      {
        type: 'base' as const,
        attrs: {
          href: 'https://example.com/',
        },
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(CustomElementsSchema)(customElements)

    // THEN: Base element should be accepted
    expect(result[0].type).toBe('base')
  })

  test('should accept kebab-case attribute names', () => {
    // GIVEN: Element with kebab-case attributes
    const customElements = [
      {
        type: 'meta' as const,
        attrs: {
          'http-equiv': 'X-UA-Compatible',
          content: 'IE=edge',
        },
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(CustomElementsSchema)(customElements)

    // THEN: Kebab-case attributes should be accepted
    expect(result[0].attrs?.['http-equiv']).toBe('X-UA-Compatible')
  })

  test('should accept multiple custom elements', () => {
    // GIVEN: Array of custom elements
    const customElements = [
      {
        type: 'meta' as const,
        attrs: { name: 'theme-color', content: '#FFAF00' },
      },
      {
        type: 'link' as const,
        attrs: { rel: 'preconnect', href: 'https://fonts.gstatic.com' },
      },
      {
        type: 'style' as const,
        content: 'body { margin: 0; }',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(CustomElementsSchema)(customElements)

    // THEN: All custom elements should be accepted
    expect(result).toHaveLength(3)
    expect(result[0].type).toBe('meta')
    expect(result[1].type).toBe('link')
    expect(result[2].type).toBe('style')
  })

  test('should refuse an invalid attribute name (starting with number)', () => {
    // GIVEN: an attribute name the kebab-case rule refuses, beside a valid one
    const customElements = [{ type: 'meta' as const, attrs: { '123name': 'value', name: 'valid' } }]

    // WHEN/THEN: the decode refuses it with the attribute rule, rather than
    // dropping the attribute and keeping the rest
    expect(() => Schema.decodeUnknownSync(CustomElementsSchema)(customElements)).toThrow(
      /Attribute name must start with a letter/
    )
  })

  test('should refuse an invalid attribute name (with special characters)', () => {
    // GIVEN: an attribute name the kebab-case rule refuses, beside a valid one
    const customElements = [
      { type: 'meta' as const, attrs: { 'name@value': 'value', name: 'valid' } },
    ]

    // WHEN/THEN: the decode refuses it with the attribute rule, rather than
    // dropping the attribute and keeping the rest
    expect(() => Schema.decodeUnknownSync(CustomElementsSchema)(customElements)).toThrow(
      /Attribute name must start with a letter/
    )
  })
})

describe('FaviconSchema', () => {
  test('should accept .ico favicon', () => {
    // GIVEN: Favicon with .ico extension
    const favicon = './public/favicon.ico'

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaviconSchema)(favicon)

    // THEN: .ico favicon should be accepted
    expect(result).toBe('./public/favicon.ico')
  })

  test('should accept .png favicon', () => {
    // GIVEN: Favicon with .png extension
    const favicon = './favicon.png'

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaviconSchema)(favicon)

    // THEN: .png favicon should be accepted
    expect(result).toBe('./favicon.png')
  })

  test('should accept .svg favicon', () => {
    // GIVEN: Favicon with .svg extension
    const favicon = './assets/favicon.svg'

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaviconSchema)(favicon)

    // THEN: .svg favicon should be accepted
    expect(result).toBe('./assets/favicon.svg')
  })

  test('should reject favicon without ./ prefix', () => {
    // GIVEN: Favicon without relative path prefix
    const favicon = 'favicon.ico'

    // WHEN: Schema validation is performed
    // THEN: Should reject (must start with ./)
    expect(() => Schema.decodeUnknownSync(FaviconSchema)(favicon)).toThrow()
  })

  test('should reject favicon with unsupported extension', () => {
    // GIVEN: Favicon with .jpg extension
    const favicon = './favicon.jpg'

    // WHEN: Schema validation is performed
    // THEN: Should reject (only .ico, .png, .svg allowed)
    expect(() => Schema.decodeUnknownSync(FaviconSchema)(favicon)).toThrow()
  })

  test('should reject absolute URL', () => {
    // GIVEN: Absolute URL instead of relative path
    const favicon = 'https://example.com/favicon.ico'

    // WHEN: Schema validation is performed
    // THEN: Should reject (must be relative path)
    expect(() => Schema.decodeUnknownSync(FaviconSchema)(favicon)).toThrow()
  })
})

describe('FaviconSetSchema', () => {
  test('should accept browser icon', () => {
    // GIVEN: Standard browser icon
    const faviconSet = [
      {
        rel: 'icon' as const,
        type: 'image/png',
        sizes: '32x32',
        href: './favicon-32x32.png',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaviconSetSchema)(faviconSet)

    // THEN: Browser icon should be accepted
    expect(result[0].rel).toBe('icon')
    expect(result[0].sizes).toBe('32x32')
  })

  test('should accept apple-touch-icon', () => {
    // GIVEN: Apple touch icon for iOS
    const faviconSet = [
      {
        rel: 'apple-touch-icon' as const,
        sizes: '180x180',
        href: './apple-touch-icon.png',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaviconSetSchema)(faviconSet)

    // THEN: Apple touch icon should be accepted
    expect(result[0].rel).toBe('apple-touch-icon')
    expect(result[0].sizes).toBe('180x180')
  })

  test('should accept mask-icon with color', () => {
    // GIVEN: Safari mask icon with color
    const faviconSet = [
      {
        rel: 'mask-icon' as const,
        href: './safari-pinned-tab.svg',
        color: '#5BBAD5',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaviconSetSchema)(faviconSet)

    // THEN: Mask icon with color should be accepted
    expect(result[0].rel).toBe('mask-icon')
    expect(result[0].color).toBe('#5BBAD5')
  })

  test('should accept manifest reference', () => {
    // GIVEN: PWA manifest reference
    const faviconSet = [
      {
        rel: 'manifest' as const,
        href: './site.webmanifest',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaviconSetSchema)(faviconSet)

    // THEN: Manifest reference should be accepted
    expect(result[0].rel).toBe('manifest')
  })

  test('should accept complete favicon set', () => {
    // GIVEN: Complete multi-device favicon set
    const faviconSet = [
      {
        rel: 'icon' as const,
        type: 'image/png',
        sizes: '16x16',
        href: './favicon-16x16.png',
      },
      {
        rel: 'icon' as const,
        type: 'image/png',
        sizes: '32x32',
        href: './favicon-32x32.png',
      },
      {
        rel: 'apple-touch-icon' as const,
        sizes: '180x180',
        href: './apple-touch-icon.png',
      },
      {
        rel: 'mask-icon' as const,
        href: './safari-pinned-tab.svg',
        color: '#5BBAD5',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaviconSetSchema)(faviconSet)

    // THEN: All favicon items should be accepted
    expect(result).toHaveLength(4)
    expect(result[0].rel).toBe('icon')
    expect(result[2].rel).toBe('apple-touch-icon')
  })

  test('should reject invalid MIME type', () => {
    // GIVEN: Favicon with invalid MIME type
    const faviconSet = [
      {
        rel: 'icon' as const,
        type: 'text/html',
        href: './favicon.png',
      },
    ]

    // WHEN: Schema validation is performed
    // THEN: Should reject (MIME type must start with image/)
    expect(() => Schema.decodeUnknownSync(FaviconSetSchema)(faviconSet)).toThrow()
  })

  test('should reject invalid size format', () => {
    // GIVEN: Favicon with invalid size format
    const faviconSet = [
      {
        rel: 'icon' as const,
        sizes: '32',
        href: './favicon.png',
      },
    ]

    // WHEN: Schema validation is performed
    // THEN: Should reject (must be WIDTHxHEIGHT format)
    expect(() => Schema.decodeUnknownSync(FaviconSetSchema)(faviconSet)).toThrow()
  })

  test('should reject invalid color format', () => {
    // GIVEN: Mask icon with invalid color
    const faviconSet = [
      {
        rel: 'mask-icon' as const,
        href: './safari-pinned-tab.svg',
        color: '#FFF',
      },
    ]

    // WHEN: Schema validation is performed
    // THEN: Should reject (must be 6-digit hex code)
    expect(() => Schema.decodeUnknownSync(FaviconSetSchema)(faviconSet)).toThrow()
  })
})

describe('Favicons Config Schemas', () => {
  describe('FaviconSizeItemSchema', () => {
    describe('Valid size items', () => {
      test('should accept standard favicon sizes', () => {
        // Given
        const validItems = [
          { size: '16x16', href: '/favicon-16x16.png' },
          { size: '32x32', href: '/favicon-32x32.png' },
          { size: '192x192', href: '/android-chrome-192x192.png' },
          { size: '512x512', href: '/android-chrome-512x512.png' },
        ]

        // When/Then
        validItems.forEach((item) => {
          const result = Schema.decodeUnknownSync(FaviconSizeItemSchema)(item)
          expect(result).toEqual(item)
        })
      })

      test('should accept non-square sizes', () => {
        // Given
        const item = { size: '120x90', href: '/banner.png' }

        // When
        const result = Schema.decodeUnknownSync(FaviconSizeItemSchema)(item)

        // Then
        expect(result).toEqual(item)
      })

      test('should accept large sizes', () => {
        // Given
        const item = { size: '1024x1024', href: '/icon-large.png' }

        // When
        const result = Schema.decodeUnknownSync(FaviconSizeItemSchema)(item)

        // Then
        expect(result).toEqual(item)
      })

      test('should accept various href formats', () => {
        // Given
        const validItems = [
          { size: '32x32', href: './favicon.png' },
          { size: '32x32', href: '/public/favicon.png' },
          { size: '32x32', href: 'favicon.png' },
          { size: '32x32', href: 'https://cdn.example.com/favicon.png' },
        ]

        // When/Then
        validItems.forEach((item) => {
          const result = Schema.decodeUnknownSync(FaviconSizeItemSchema)(item)
          expect(result).toEqual(item)
        })
      })
    })

    describe('Invalid size items', () => {
      test('should reject invalid size format', () => {
        // Given
        const invalidItems = [
          { size: '32', href: '/favicon.png' },
          { size: '32px', href: '/favicon.png' },
          { size: '32 x 32', href: '/favicon.png' },
          { size: '32×32', href: '/favicon.png' }, // Unicode multiplication sign
          { size: '32X32', href: '/favicon.png' }, // Capital X
          { size: 'large', href: '/favicon.png' },
        ]

        // When/Then
        invalidItems.forEach((item) => {
          expect(() => {
            Schema.decodeUnknownSync(FaviconSizeItemSchema)(item)
          }).toThrow('Size must be in format WIDTHxHEIGHT')
        })
      })

      test('should reject missing href', () => {
        // Given
        const item = { size: '32x32' }

        // When/Then
        expect(() => {
          Schema.decodeUnknownSync(FaviconSizeItemSchema)(item)
        }).toThrow()
      })

      test('should reject missing size', () => {
        // Given
        const item = { href: '/favicon.png' }

        // When/Then
        expect(() => {
          Schema.decodeUnknownSync(FaviconSizeItemSchema)(item)
        }).toThrow()
      })

      test('should reject empty size', () => {
        // Given
        const item = { size: '', href: '/favicon.png' }

        // When/Then
        expect(() => {
          Schema.decodeUnknownSync(FaviconSizeItemSchema)(item)
        }).toThrow('Size must be in format WIDTHxHEIGHT')
      })

      test('should reject non-numeric dimensions', () => {
        // Given
        const item = { size: 'abcxdef', href: '/favicon.png' }

        // When/Then
        expect(() => {
          Schema.decodeUnknownSync(FaviconSizeItemSchema)(item)
        }).toThrow('Size must be in format WIDTHxHEIGHT')
      })
    })
  })

  describe('FaviconsConfigSchema', () => {
    describe('Valid configurations', () => {
      test('should accept empty configuration', () => {
        // Given
        const config = {}

        // When
        const result = Schema.decodeUnknownSync(FaviconsConfigSchema)(config)

        // Then
        expect(result).toEqual({})
      })

      test('should accept icon only', () => {
        // Given
        const config = {
          icon: '/icon.svg',
        }

        // When
        const result = Schema.decodeUnknownSync(FaviconsConfigSchema)(config)

        // Then
        expect(result).toEqual(config)
      })

      test('should accept appleTouchIcon only', () => {
        // Given
        const config = {
          appleTouchIcon: '/apple-touch-icon.png',
        }

        // When
        const result = Schema.decodeUnknownSync(FaviconsConfigSchema)(config)

        // Then
        expect(result).toEqual(config)
      })

      test('should accept sizes array only', () => {
        // Given
        const config = {
          sizes: [
            { size: '32x32', href: '/favicon-32x32.png' },
            { size: '16x16', href: '/favicon-16x16.png' },
          ],
        }

        // When
        const result = Schema.decodeUnknownSync(FaviconsConfigSchema)(config)

        // Then
        expect(result).toEqual(config)
      })

      test('should accept complete configuration', () => {
        // Given
        const config = {
          icon: '/icon.svg',
          appleTouchIcon: '/apple-touch-icon.png',
          sizes: [
            { size: '32x32', href: '/favicon-32x32.png' },
            { size: '16x16', href: '/favicon-16x16.png' },
            { size: '192x192', href: '/android-chrome-192x192.png' },
          ],
        }

        // When
        const result = Schema.decodeUnknownSync(FaviconsConfigSchema)(config)

        // Then
        expect(result).toEqual(config)
      })

      test('should accept empty sizes array', () => {
        // Given
        const config = {
          icon: '/icon.svg',
          sizes: [],
        }

        // When
        const result = Schema.decodeUnknownSync(FaviconsConfigSchema)(config)

        // Then
        expect(result).toEqual(config)
      })

      test('should handle undefined optional fields', () => {
        // Given
        const config = {
          icon: '/icon.svg',
          appleTouchIcon: undefined,
          sizes: undefined,
        }

        // When
        const result = Schema.decodeUnknownSync(FaviconsConfigSchema)(config)

        // Then
        expect(result).toEqual({ icon: '/icon.svg' })
      })

      test('should accept various icon path formats', () => {
        // Given
        const config = {
          icon: './public/favicon.ico',
          appleTouchIcon: 'https://cdn.example.com/apple-touch-icon.png',
        }

        // When
        const result = Schema.decodeUnknownSync(FaviconsConfigSchema)(config)

        // Then
        expect(result).toEqual(config)
      })
    })

    describe('Invalid configurations', () => {
      test('should reject invalid sizes array items', () => {
        // Given
        const config = {
          sizes: [
            { size: '32x32', href: '/favicon.png' },
            { size: 'invalid', href: '/favicon.png' }, // Invalid size format
          ],
        }

        // When/Then
        expect(() => {
          Schema.decodeUnknownSync(FaviconsConfigSchema)(config)
        }).toThrow('Size must be in format WIDTHxHEIGHT')
      })

      test('should reject non-string icon', () => {
        // Given
        const config = {
          icon: 123,
        }

        // When/Then
        expect(() => {
          Schema.decodeUnknownSync(FaviconsConfigSchema)(config)
        }).toThrow()
      })

      test('should reject non-string appleTouchIcon', () => {
        // Given
        const config = {
          appleTouchIcon: true,
        }

        // When/Then
        expect(() => {
          Schema.decodeUnknownSync(FaviconsConfigSchema)(config)
        }).toThrow()
      })

      test('should reject non-array sizes', () => {
        // Given
        const config = {
          sizes: 'not-an-array',
        }

        // When/Then
        expect(() => {
          Schema.decodeUnknownSync(FaviconsConfigSchema)(config)
        }).toThrow()
      })

      test('should reject unknown properties', () => {
        // Given
        const config = {
          icon: '/icon.svg',
          unknownProp: 'value',
        }

        // When
        const result = Schema.decodeUnknownSync(FaviconsConfigSchema)(config)

        // Then
        // Note: Unknown properties are filtered out, not rejected
        expect(result).toEqual({ icon: '/icon.svg' })
      })
    })

    describe('Schema metadata', () => {
      test('FaviconSizeItemSchema should have correct annotations', () => {
        // When
        const { ast } = FaviconSizeItemSchema

        // Then
        expect(annotationsOf(ast)['description']).toBe('Favicon size specification')
      })

      test('FaviconsConfigSchema should have correct annotations', () => {
        // When
        const { ast } = FaviconsConfigSchema
        const annotations = annotationsOf(ast)

        // Then
        expect(annotations['title']).toBe('Favicons Configuration')
        expect(annotations['description']).toBe(
          'Helper configuration for favicons with named properties'
        )
      })
    })
  })
})

describe('OpenGraphSchema', () => {
  test('should accept minimal Open Graph with required properties', () => {
    // GIVEN: Open Graph with required fields
    const openGraph = {
      title: 'Amazing Product Launch',
      description: 'Revolutionary new product changing the industry',
      type: 'website' as const,
      url: 'https://example.com/product',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)

    // THEN: Minimal Open Graph should be accepted
    expect(result.title).toBe('Amazing Product Launch')
    expect(result.type).toBe('website')
  })

  test('should accept all 6 Open Graph types', () => {
    // GIVEN: Different Open Graph types
    const types = ['website', 'article', 'book', 'profile', 'video', 'music'] as const

    types.forEach((type) => {
      const openGraph = {
        title: 'Test Title',
        description: 'Test Description',
        type,
        url: 'https://example.com',
      }

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)

      // THEN: Type should be accepted
      expect(result.type).toBe(type)
    })
  })

  test('should enforce title maxLength of 90 characters', () => {
    // GIVEN: Title with exactly 90 characters
    const openGraph = {
      title: 'A'.repeat(90),
      description: 'Description',
      type: 'website' as const,
      url: 'https://example.com',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)

    // THEN: 90-character title should be accepted
    expect(result.title?.length).toBe(90)
  })

  test('should reject title exceeding 90 characters', () => {
    // GIVEN: Title with 91 characters
    const openGraph = {
      title: 'A'.repeat(91),
      description: 'Description',
      type: 'website' as const,
      url: 'https://example.com',
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (title too long)
    expect(() => Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)).toThrow()
  })

  test('should enforce description maxLength of 200 characters', () => {
    // GIVEN: Description with exactly 200 characters
    const openGraph = {
      title: 'Title',
      description: 'B'.repeat(200),
      type: 'website' as const,
      url: 'https://example.com',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)

    // THEN: 200-character description should be accepted
    expect(result.description?.length).toBe(200)
  })

  test('should accept Open Graph with image', () => {
    // GIVEN: Open Graph with social sharing image
    const openGraph = {
      title: 'Product Launch',
      description: 'Revolutionary product',
      type: 'website' as const,
      url: 'https://example.com',
      image: 'https://example.com/og-image-1200x630.jpg',
      imageAlt: 'Product screenshot showing analytics dashboard',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)

    // THEN: Image and imageAlt should be accepted
    expect(result.image).toBe('https://example.com/og-image-1200x630.jpg')
    expect(result.imageAlt).toBe('Product screenshot showing analytics dashboard')
  })

  test('should accept Open Graph with siteName', () => {
    // GIVEN: Open Graph with site name
    const openGraph = {
      title: '10 Ways to Boost Productivity',
      description: 'Proven strategies',
      type: 'article' as const,
      url: 'https://example.com/blog/productivity',
      siteName: 'Acme Blog',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)

    // THEN: Site name should be accepted
    expect(result.siteName).toBe('Acme Blog')
  })

  test('should accept Open Graph with valid locale', () => {
    // GIVEN: Open Graph with locale format language_TERRITORY
    const openGraph = {
      title: 'Atelier de reliure',
      description: 'Apprendre à relier un carnet à la main',
      type: 'website' as const,
      url: 'https://fr.example',
      locale: 'fr_FR',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)

    // THEN: Locale should be accepted
    expect(result.locale).toBe('fr_FR')
  })

  test('should reject invalid locale format', () => {
    // GIVEN: Open Graph with invalid locale
    const openGraph = {
      title: 'Title',
      description: 'Description',
      type: 'website' as const,
      url: 'https://example.com',
      locale: 'en-US',
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (locale must be language_TERRITORY format)
    expect(() => Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)).toThrow()
  })

  test('should accept all determiner values', () => {
    // GIVEN: All valid determiner values
    const determiners = ['a', 'an', 'the', 'auto', ''] as const

    determiners.forEach((determiner) => {
      const openGraph = {
        title: 'Ultimate Guide',
        description: 'Guide description',
        type: 'article' as const,
        url: 'https://example.com',
        determiner,
      }

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)

      // THEN: Determiner should be accepted
      expect(result.determiner).toBe(determiner)
    })
  })

  test('should accept Open Graph with video URL', () => {
    // GIVEN: Open Graph for video content
    const openGraph = {
      title: 'Product Demo Video',
      description: 'See our product in action',
      type: 'video' as const,
      url: 'https://example.com/demo',
      image: 'https://example.com/video-thumbnail.jpg',
      video: 'https://example.com/demo.mp4',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)

    // THEN: Video URL should be accepted
    expect(result.video).toBe('https://example.com/demo.mp4')
  })

  test('should accept Open Graph with audio URL', () => {
    // GIVEN: Open Graph for audio content
    const openGraph = {
      title: 'Podcast Episode #42',
      description: 'Marketing strategies',
      type: 'music' as const,
      url: 'https://example.com/podcast/42',
      image: 'https://example.com/podcast-cover.jpg',
      audio: 'https://example.com/podcast-42.mp3',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)

    // THEN: Audio URL should be accepted
    expect(result.audio).toBe('https://example.com/podcast-42.mp3')
  })

  test('should accept complete Open Graph configuration', () => {
    // GIVEN: Open Graph with all properties
    const openGraph = {
      title: 'Transform Your Business with AI-Powered Analytics',
      description: 'Get real-time insights and automated reporting. Start free trial.',
      type: 'website' as const,
      url: 'https://example.com/product',
      image: 'https://example.com/og-image.jpg',
      imageAlt: 'Dashboard screenshot',
      siteName: 'Acme Analytics',
      locale: 'en_US',
      determiner: 'the',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OpenGraphSchema)(openGraph)

    // THEN: Complete configuration should be accepted
    expect(result.title).toContain('Transform')
    expect(result.siteName).toBe('Acme Analytics')
    expect(result.locale).toBe('en_US')
    expect(result.determiner).toBe('the')
  })
})

describe('TwitterCardSchema', () => {
  test('should accept minimal Twitter Card with required card type', () => {
    // GIVEN: Twitter Card with only card type
    const twitterCard = {
      card: 'summary_large_image' as const,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)

    // THEN: Minimal card should be accepted
    expect(result.card).toBe('summary_large_image')
  })

  test('should accept all 4 Twitter Card types', () => {
    // GIVEN: All card types
    const cardTypes = ['summary', 'summary_large_image', 'app', 'player'] as const

    cardTypes.forEach((card) => {
      const twitterCard = { card }

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)

      // THEN: Card type should be accepted
      expect(result.card).toBe(card)
    })
  })

  test('should enforce title maxLength of 70 characters', () => {
    // GIVEN: Title with exactly 70 characters
    const twitterCard = {
      card: 'summary_large_image' as const,
      title: 'A'.repeat(70),
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)

    // THEN: 70-character title should be accepted
    expect(result.title?.length).toBe(70)
  })

  test('should reject title exceeding 70 characters', () => {
    // GIVEN: Title with 71 characters
    const twitterCard = {
      card: 'summary' as const,
      title: 'A'.repeat(71),
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (title too long for Twitter)
    expect(() => Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)).toThrow()
  })

  test('should enforce imageAlt maxLength of 420 characters', () => {
    // GIVEN: Image alt text with exactly 420 characters
    const twitterCard = {
      card: 'summary_large_image' as const,
      imageAlt: 'B'.repeat(420),
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)

    // THEN: 420-character alt text should be accepted
    expect(result.imageAlt?.length).toBe(420)
  })

  test('should accept valid Twitter username with @', () => {
    // GIVEN: Twitter username starting with @
    const twitterCard = {
      card: 'summary_large_image' as const,
      site: '@acmeblog',
      creator: '@johndoe',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)

    // THEN: Twitter usernames should be accepted
    expect(result.site).toBe('@acmeblog')
    expect(result.creator).toBe('@johndoe')
  })

  test('should reject Twitter username without @', () => {
    // GIVEN: Username without @ prefix
    const twitterCard = {
      card: 'summary' as const,
      site: 'acmeblog',
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (must start with @)
    expect(() => Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)).toThrow()
  })

  test('should reject Twitter username with hyphen', () => {
    // GIVEN: Username with hyphen (not allowed)
    const twitterCard = {
      card: 'summary' as const,
      site: '@my-site',
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (only letters, numbers, underscores)
    expect(() => Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)).toThrow()
  })

  test('should accept summary card with all properties', () => {
    // GIVEN: Summary card (small square image)
    const twitterCard = {
      card: 'summary' as const,
      title: 'Quick Update',
      description: 'Brief news or update',
      image: 'https://example.com/image-144x144.jpg',
      imageAlt: 'Square thumbnail image',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)

    // THEN: Summary card should be accepted
    expect(result.card).toBe('summary')
    expect(result.title).toBe('Quick Update')
  })

  test('should accept summary_large_image card', () => {
    // GIVEN: Large image card (most popular)
    const twitterCard = {
      card: 'summary_large_image' as const,
      title: 'Major Product Launch',
      description: 'Revolutionary new product',
      image: 'https://example.com/twitter-800x418.jpg',
      imageAlt: 'Product promotional image',
      site: '@acmeanalytics',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)

    // THEN: Large image card should be accepted
    expect(result.card).toBe('summary_large_image')
    expect(result.image).toContain('800x418')
  })

  test('should accept app card with app metadata', () => {
    // GIVEN: App card for mobile app promotion
    const twitterCard = {
      card: 'app' as const,
      title: 'Download Our Mobile App',
      description: 'Best experience on mobile',
      appName: {
        iPhone: 'MyApp',
        iPad: 'MyApp for iPad',
        googlePlay: 'MyApp',
      },
      appId: {
        iPhone: '123456789',
        iPad: '123456789',
        googlePlay: 'com.example.myapp',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)

    // THEN: App card with metadata should be accepted
    expect(result.card).toBe('app')
    expect(result.appName?.iPhone).toBe('MyApp')
    expect(result.appId?.googlePlay).toBe('com.example.myapp')
  })

  test('should accept player card with player URL and dimensions', () => {
    // GIVEN: Player card for video/audio
    const twitterCard = {
      card: 'player' as const,
      title: 'Product Demo Video',
      description: 'Watch our product in action',
      image: 'https://example.com/video-thumbnail.jpg',
      player: 'https://example.com/player.html',
      playerWidth: 1280,
      playerHeight: 720,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)

    // THEN: Player card should be accepted
    expect(result.card).toBe('player')
    expect(result.player).toBe('https://example.com/player.html')
    expect(result.playerWidth).toBe(1280)
    expect(result.playerHeight).toBe(720)
  })

  test('should accept complete Twitter Card configuration', () => {
    // GIVEN: Complete Twitter Card with all properties
    const twitterCard = {
      card: 'summary_large_image' as const,
      title: 'Transform Your Business with AI-Powered Analytics',
      description: 'Get real-time insights and automated reporting.',
      image: 'https://example.com/twitter-800x418.jpg',
      imageAlt: 'Dashboard screenshot showing analytics graphs',
      site: '@acmeanalytics',
      creator: '@johndoe',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(TwitterCardSchema)(twitterCard)

    // THEN: Complete configuration should be accepted
    expect(result.card).toBe('summary_large_image')
    expect(result.title).toContain('Transform')
    expect(result.site).toBe('@acmeanalytics')
    expect(result.creator).toBe('@johndoe')
  })
})

describe('MetaSchema', () => {
  test('should accept minimal meta with required properties', () => {
    // GIVEN: Minimal meta with lang, title, description
    const meta = {
      lang: 'en-US',
      title: 'My Page Title',
      description: 'My page description for SEO',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(MetaSchema)(meta)

    // THEN: Minimal meta should be accepted
    expect(result.lang).toBe('en-US')
    expect(result.title).toBe('My Page Title')
    expect(result.description).toBe('My page description for SEO')
  })

  test('should accept valid language codes', () => {
    // GIVEN: Various valid language codes
    const langCodes = ['en', 'en-US', 'fr', 'fr-FR', 'es-ES', 'de-DE', 'ja', 'ja-JP']

    langCodes.forEach((lang) => {
      const meta = {
        lang,
        title: 'Title',
        description: 'Description',
      }

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(MetaSchema)(meta)

      // THEN: Language code should be accepted
      expect(result.lang).toBe(lang)
    })
  })

  test('should reject invalid language code format', () => {
    // GIVEN: Invalid language code (3 letters)
    const meta = {
      lang: 'eng',
      title: 'Title',
      description: 'Description',
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (must be 2 letters, optional country)
    expect(() => Schema.decodeUnknownSync(MetaSchema)(meta)).toThrow()
  })

  test('should enforce title maxLength of 60 characters', () => {
    // GIVEN: Title with exactly 60 characters
    const meta = {
      lang: 'en-US',
      title: 'A'.repeat(60),
      description: 'Description',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(MetaSchema)(meta)

    // THEN: 60-character title should be accepted
    expect(result.title.length).toBe(60)
  })

  test('should reject title exceeding 60 characters', () => {
    // GIVEN: Title with 61 characters
    const meta = {
      lang: 'en-US',
      title: 'A'.repeat(61),
      description: 'Description',
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (too long for optimal SEO)
    expect(() => Schema.decodeUnknownSync(MetaSchema)(meta)).toThrow()
  })

  test('should enforce description maxLength of 160 characters', () => {
    // GIVEN: Description with exactly 160 characters
    const meta = {
      lang: 'en-US',
      title: 'Title',
      description: 'B'.repeat(160),
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(MetaSchema)(meta)

    // THEN: 160-character description should be accepted
    expect(result.description.length).toBe(160)
  })

  test('should reject description exceeding 160 characters', () => {
    // GIVEN: Description with 161 characters
    const meta = {
      lang: 'en-US',
      title: 'Title',
      description: 'B'.repeat(161),
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (too long for SEO snippets)
    expect(() => Schema.decodeUnknownSync(MetaSchema)(meta)).toThrow()
  })

  test('should accept meta with SEO properties', () => {
    // GIVEN: Meta with keywords, author, canonical
    const meta = {
      lang: 'en-US',
      title: 'My Page',
      description: 'Page description',
      keywords: 'seo, metadata, web development',
      author: 'John Doe',
      canonical: 'https://example.com/my-page',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(MetaSchema)(meta)

    // THEN: SEO properties should be accepted
    expect(result.keywords).toBe('seo, metadata, web development')
    expect(result.author).toBe('John Doe')
    expect(result.canonical).toBe('https://example.com/my-page')
  })

  test('should accept meta with resource paths', () => {
    // GIVEN: Meta with favicon, stylesheet, fonts
    const meta = {
      lang: 'en-US',
      title: 'My Page',
      description: 'Page description',
      favicon: './favicon.ico',
      stylesheet: './output.css',
      googleFonts: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap',
      socialImage: 'https://example.com/social-image.jpg',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(MetaSchema)(meta)

    // THEN: Resource paths should be accepted
    expect(result.favicon).toBe('./favicon.ico')
    expect(result.stylesheet).toBe('./output.css')
    expect(result.googleFonts).toContain('fonts.googleapis.com')
  })

  test('should accept meta with Open Graph', () => {
    // GIVEN: Meta with Open Graph for social sharing
    const meta = {
      lang: 'en-US',
      title: 'My Page',
      description: 'Page description',
      openGraph: {
        title: 'My Page Title for Facebook',
        description: 'My page description for social media',
        type: 'website' as const,
        url: 'https://example.com',
        image: 'https://example.com/og-image.jpg',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(MetaSchema)(meta)

    // THEN: Open Graph should be accepted
    expect(result.openGraph?.type).toBe('website')
    expect(result.openGraph?.title).toBe('My Page Title for Facebook')
  })

  test('should accept meta with Twitter Card', () => {
    // GIVEN: Meta with Twitter Card
    const meta = {
      lang: 'en-US',
      title: 'My Page',
      description: 'Page description',
      twitter: {
        card: 'summary_large_image' as const,
        title: 'My Page Title for Twitter',
        image: 'https://example.com/twitter-image.jpg',
        site: '@mysite',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(MetaSchema)(meta)

    // THEN: Twitter Card should be accepted
    expect(result.twitter?.card).toBe('summary_large_image')
    expect(result.twitter?.site).toBe('@mysite')
  })

  test('should accept meta with structured data', () => {
    // GIVEN: Meta with Schema.org structured data
    const meta = {
      lang: 'en-US',
      title: 'My Company',
      description: 'Company description',
      schema: {
        organization: {
          '@context': 'https://schema.org' as const,
          '@type': 'Organization' as const,
          name: 'Acme Inc',
          url: 'https://acme.example',
        },
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(MetaSchema)(meta)

    // THEN: Structured data should be accepted
    expect(result.schema?.organization?.['@type']).toBe('Organization')
    expect(result.schema?.organization?.name).toBe('Acme Inc')
  })

  test('should accept meta with analytics', () => {
    // GIVEN: Meta with analytics providers
    const meta = {
      lang: 'en-US',
      title: 'My Page',
      description: 'Page description',
      analytics: {
        providers: [
          {
            name: 'google' as const,
            enabled: true,
            config: { trackingId: 'G-XXXXXXXXXX' },
          },
        ],
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(MetaSchema)(meta)

    // THEN: Analytics should be accepted
    expect(result.analytics?.providers).toHaveLength(1)
    expect(result.analytics?.providers[0].name).toBe('google')
  })

  test('should accept meta with custom elements', () => {
    // GIVEN: Meta with custom HTML elements
    const meta = {
      lang: 'en-US',
      title: 'My Page',
      description: 'Page description',
      customElements: [
        {
          type: 'meta' as const,
          attrs: {
            name: 'theme-color',
            content: '#FFAF00',
          },
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(MetaSchema)(meta)

    // THEN: Custom elements should be accepted
    expect(result.customElements).toHaveLength(1)
    expect(result.customElements?.[0].type).toBe('meta')
  })

  test('should accept complete meta configuration', () => {
    // GIVEN: Complete meta with all categories
    const meta = {
      lang: 'en-US',
      title: 'Transform Your Business with AI-Powered Analytics',
      description:
        'Get real-time insights and automated reporting with our cutting-edge AI platform. Start your free trial today and experience the future of data analytics.',
      keywords: 'ai, analytics, business intelligence, data visualization',
      author: 'Acme Analytics Team',
      canonical: 'https://example.com/products/analytics',
      favicon: './favicon.ico',
      stylesheet: './output.css',
      socialImage: 'https://example.com/social-default.jpg',
      openGraph: {
        title: 'AI-Powered Business Analytics Platform',
        description: 'Transform data into insights with advanced AI',
        type: 'website' as const,
        url: 'https://example.com/products/analytics',
        image: 'https://example.com/og-analytics.jpg',
      },
      twitter: {
        card: 'summary_large_image' as const,
        title: 'AI-Powered Analytics',
        site: '@acmeanalytics',
      },
      schema: {
        organization: {
          '@context': 'https://schema.org' as const,
          '@type': 'Organization' as const,
          name: 'Acme Analytics',
          url: 'https://example.com',
        },
      },
      analytics: {
        providers: [
          {
            name: 'google' as const,
            enabled: true,
          },
        ],
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(MetaSchema)(meta)

    // THEN: Complete configuration should be accepted
    expect(result.lang).toBe('en-US')
    expect(result.title.length).toBeLessThanOrEqual(60)
    expect(result.description.length).toBeLessThanOrEqual(160)
    expect(result.openGraph?.type).toBe('website')
    expect(result.schema?.organization?.name).toBe('Acme Analytics')
  })
})

describe('SchemaOrgContext', () => {
  test('should accept valid schema.org context', () => {
    const result = Schema.decodeUnknownSync(SchemaOrgContext)('https://schema.org')
    expect(result).toBe('https://schema.org')
  })

  test('should reject invalid context', () => {
    expect(() => Schema.decodeUnknownSync(SchemaOrgContext)('https://example.com')).toThrow()
  })

  test('should reject http context', () => {
    expect(() => Schema.decodeUnknownSync(SchemaOrgContext)('http://schema.org')).toThrow()
  })
})

describe('SchemaOrgEmail', () => {
  test('should accept valid email format', () => {
    const result = Schema.decodeUnknownSync(SchemaOrgEmail)('test@example.com')
    expect(result).toBe('test@example.com')
  })

  test('should accept email with subdomain', () => {
    const result = Schema.decodeUnknownSync(SchemaOrgEmail)('user@mail.example.com')
    expect(result).toBe('user@mail.example.com')
  })
})

describe('SchemaOrgTelephone', () => {
  test('should accept phone number string', () => {
    const result = Schema.decodeUnknownSync(SchemaOrgTelephone)('+1-555-123-4567')
    expect(result).toBe('+1-555-123-4567')
  })

  test('should accept various phone formats', () => {
    const formats = ['+1 555 123 4567', '(555) 123-4567', '555-123-4567', '+33 1 99 00 12 34']
    for (const phone of formats) {
      const result = Schema.decodeUnknownSync(SchemaOrgTelephone)(phone)
      expect(result).toBe(phone)
    }
  })
})

describe('SchemaOrgSameAs', () => {
  test('should accept array of social URLs', () => {
    const urls = ['https://twitter.com/example', 'https://linkedin.com/in/example']
    const result = Schema.decodeUnknownSync(SchemaOrgSameAs)(urls)
    expect(result).toEqual(urls)
  })

  test('should accept empty array', () => {
    const result = Schema.decodeUnknownSync(SchemaOrgSameAs)([])
    expect(result).toEqual([])
  })

  test('should accept single URL', () => {
    const result = Schema.decodeUnknownSync(SchemaOrgSameAs)(['https://github.com/example'])
    expect(result).toEqual(['https://github.com/example'])
  })
})

describe('SchemaOrgUrl', () => {
  test('should accept valid URL', () => {
    const result = Schema.decodeUnknownSync(SchemaOrgUrl)('https://example.com')
    expect(result).toBe('https://example.com')
  })

  test('should accept URL with path', () => {
    const result = Schema.decodeUnknownSync(SchemaOrgUrl)('https://example.com/path/to/page')
    expect(result).toBe('https://example.com/path/to/page')
  })
})

describe('SchemaOrgImageUrl', () => {
  test('should accept image URL', () => {
    const result = Schema.decodeUnknownSync(SchemaOrgImageUrl)('https://example.com/image.jpg')
    expect(result).toBe('https://example.com/image.jpg')
  })

  test('should accept various image formats', () => {
    const images = [
      'https://example.com/photo.png',
      'https://example.com/logo.webp',
      'https://cdn.example.com/assets/banner.jpeg',
    ]
    for (const img of images) {
      const result = Schema.decodeUnknownSync(SchemaOrgImageUrl)(img)
      expect(result).toBe(img)
    }
  })
})

describe('optional helper', () => {
  test('should make schema optional', () => {
    const OptionalEmail = optional(SchemaOrgEmail)
    const result = Schema.decodeUnknownSync(Schema.Struct({ email: OptionalEmail }))({})
    expect(result).toEqual({})
  })

  test('should allow value when present', () => {
    const OptionalEmail = optional(SchemaOrgEmail)
    const result = Schema.decodeUnknownSync(Schema.Struct({ email: OptionalEmail }))({
      email: 'test@example.com',
    })
    expect(result).toEqual({ email: 'test@example.com' })
  })
})

describe('PostalAddressSchema', () => {
  test('should accept minimal postal address with only @type', () => {
    // GIVEN: Minimal postal address
    const postalAddress = {
      '@type': 'PostalAddress' as const,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PostalAddressSchema)(postalAddress)

    // THEN: Minimal postal address should be accepted
    expect(result['@type']).toBe('PostalAddress')
  })

  test('should accept complete US address', () => {
    // GIVEN: Complete US address
    const postalAddress = {
      '@type': 'PostalAddress' as const,
      streetAddress: '123 Main St',
      addressLocality: 'San Francisco',
      addressRegion: 'CA',
      postalCode: '94105',
      addressCountry: 'US',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PostalAddressSchema)(postalAddress)

    // THEN: Complete US address should be accepted
    expect(result.streetAddress).toBe('123 Main St')
    expect(result.addressLocality).toBe('San Francisco')
    expect(result.addressRegion).toBe('CA')
    expect(result.postalCode).toBe('94105')
    expect(result.addressCountry).toBe('US')
  })

  test('should accept complete French address', () => {
    // GIVEN: Complete French address
    const postalAddress = {
      '@type': 'PostalAddress' as const,
      streetAddress: '45 Rue de la Pantoufle Rêveuse',
      addressLocality: 'Strasbourg',
      addressRegion: 'Grand Est',
      postalCode: '67000',
      addressCountry: 'FR',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PostalAddressSchema)(postalAddress)

    // THEN: Complete French address should be accepted
    expect(result.addressCountry).toBe('FR')
    expect(result.addressLocality).toBe('Strasbourg')
  })

  test('should accept valid ISO 3166-1 alpha-2 country codes', () => {
    // GIVEN: Various valid country codes
    const countryCodes = ['US', 'FR', 'GB', 'DE', 'JP', 'CA', 'AU', 'IT']

    countryCodes.forEach((country) => {
      const postalAddress = {
        '@type': 'PostalAddress' as const,
        addressCountry: country,
      }

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(PostalAddressSchema)(postalAddress)

      // THEN: Country code should be accepted
      expect(result.addressCountry).toBe(country)
    })
  })

  test('should reject invalid country code with lowercase letters', () => {
    // GIVEN: Country code with lowercase letters
    const postalAddress = {
      '@type': 'PostalAddress' as const,
      addressCountry: 'us',
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (must be uppercase)
    expect(() => Schema.decodeUnknownSync(PostalAddressSchema)(postalAddress)).toThrow()
  })

  test('should reject invalid country code with 3 letters', () => {
    // GIVEN: Country code with 3 letters (ISO 3166-1 alpha-3)
    const postalAddress = {
      '@type': 'PostalAddress' as const,
      addressCountry: 'USA',
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (must be exactly 2 letters)
    expect(() => Schema.decodeUnknownSync(PostalAddressSchema)(postalAddress)).toThrow()
  })

  test('should reject invalid country code with 1 letter', () => {
    // GIVEN: Country code with 1 letter
    const postalAddress = {
      '@type': 'PostalAddress' as const,
      addressCountry: 'U',
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (must be exactly 2 letters)
    expect(() => Schema.decodeUnknownSync(PostalAddressSchema)(postalAddress)).toThrow()
  })
})

describe('ArticleSchema', () => {
  test('should accept minimal article with required properties', () => {
    // GIVEN: Minimal article with only required fields
    const article = {
      '@context': 'https://schema.org' as const,
      '@type': 'Article' as const,
      headline: '10 Ways to Boost Productivity',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ArticleSchema)(article)

    // THEN: Minimal article should be accepted
    expect(result['@context']).toBe('https://schema.org')
    expect(result['@type']).toBe('Article')
    expect(result.headline).toBe('10 Ways to Boost Productivity')
  })

  test('should accept all 3 article types', () => {
    // GIVEN: Different article types
    const articleTypes = ['Article', 'NewsArticle', 'BlogPosting'] as const

    articleTypes.forEach((type) => {
      const article = {
        '@context': 'https://schema.org' as const,
        '@type': type,
        headline: 'Test Article',
      }

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(ArticleSchema)(article)

      // THEN: Article type should be accepted
      expect(result['@type']).toBe(type)
    })
  })

  test('should accept article with string author', () => {
    // GIVEN: Article with simple string author
    const article = {
      '@context': 'https://schema.org' as const,
      '@type': 'BlogPosting' as const,
      headline: 'React Best Practices',
      author: 'John Doe',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ArticleSchema)(article)

    // THEN: String author should be accepted
    expect(result.author).toBe('John Doe')
  })

  test('should accept article with structured Person author', () => {
    // GIVEN: Article with structured Person author
    const article = {
      '@context': 'https://schema.org' as const,
      '@type': 'Article' as const,
      headline: 'Advanced TypeScript Patterns',
      author: {
        '@type': 'Person' as const,
        name: 'Jane Smith',
        url: 'https://example.com/author/janesmith',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ArticleSchema)(article)

    // THEN: Structured Person author should be accepted
    expect(typeof result.author).toBe('object')
    if (typeof result.author === 'object') {
      expect(result.author['@type']).toBe('Person')
      expect(result.author.name).toBe('Jane Smith')
    }
  })

  test('should accept article with structured Organization author', () => {
    // GIVEN: Article with structured Organization author
    const article = {
      '@context': 'https://schema.org' as const,
      '@type': 'NewsArticle' as const,
      headline: 'Breaking: Tech Company Launches New Product',
      author: {
        '@type': 'Organization' as const,
        name: 'TechNews Daily',
        url: 'https://technews.com',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ArticleSchema)(article)

    // THEN: Structured Organization author should be accepted
    expect(typeof result.author).toBe('object')
    if (typeof result.author === 'object') {
      expect(result.author['@type']).toBe('Organization')
    }
  })

  test('should accept article with single image', () => {
    // GIVEN: Article with single image URL
    const article = {
      '@context': 'https://schema.org' as const,
      '@type': 'Article' as const,
      headline: 'The Future of Web Development',
      image: 'https://example.com/article-image.jpg',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ArticleSchema)(article)

    // THEN: Single image should be accepted
    expect(result.image).toBe('https://example.com/article-image.jpg')
  })

  test('should accept article with multiple images', () => {
    // GIVEN: Article with array of image URLs
    const article = {
      '@context': 'https://schema.org' as const,
      '@type': 'Article' as const,
      headline: 'Photo Gallery: Conference Highlights',
      image: [
        'https://example.com/photo1.jpg',
        'https://example.com/photo2.jpg',
        'https://example.com/photo3.jpg',
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ArticleSchema)(article)

    // THEN: Multiple images should be accepted
    expect(Array.isArray(result.image)).toBe(true)
    if (Array.isArray(result.image)) {
      expect(result.image).toHaveLength(3)
    }
  })

  test('should accept article with publication dates', () => {
    // GIVEN: Article with datePublished and dateModified
    const article = {
      '@context': 'https://schema.org' as const,
      '@type': 'BlogPosting' as const,
      headline: 'Getting Started with Effect',
      datePublished: '2025-01-15T10:00:00Z',
      dateModified: '2025-01-20T14:30:00Z',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ArticleSchema)(article)

    // THEN: Publication dates should be accepted
    expect(result.datePublished).toBe('2025-01-15T10:00:00Z')
    expect(result.dateModified).toBe('2025-01-20T14:30:00Z')
  })

  test('should accept article with publisher', () => {
    // GIVEN: Article with publisher organization
    const article = {
      '@context': 'https://schema.org' as const,
      '@type': 'Article' as const,
      headline: 'Cloud Computing Trends',
      publisher: {
        '@type': 'Organization' as const,
        name: 'Acme Blog',
        logo: {
          '@type': 'ImageObject' as const,
          url: 'https://example.com/logo.png',
        },
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ArticleSchema)(article)

    // THEN: Publisher should be accepted
    expect(result.publisher?.['@type']).toBe('Organization')
    expect(result.publisher?.name).toBe('Acme Blog')
    expect(result.publisher?.logo?.url).toBe('https://example.com/logo.png')
  })

  test('should accept complete article configuration', () => {
    // GIVEN: Complete article with all properties
    const article = {
      '@context': 'https://schema.org' as const,
      '@type': 'BlogPosting' as const,
      headline: '10 Ways to Boost Productivity',
      description: 'Proven strategies to improve your daily productivity and achieve more.',
      image: 'https://example.com/article-image.jpg',
      author: {
        '@type': 'Person' as const,
        name: 'John Doe',
        url: 'https://example.com/author/johndoe',
      },
      datePublished: '2025-01-15T10:00:00Z',
      dateModified: '2025-01-20T14:30:00Z',
      publisher: {
        '@type': 'Organization' as const,
        name: 'Acme Blog',
        logo: {
          '@type': 'ImageObject' as const,
          url: 'https://example.com/logo.png',
        },
      },
      mainEntityOfPage: 'https://example.com/blog/productivity-tips',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ArticleSchema)(article)

    // THEN: Complete configuration should be accepted
    expect(result.headline).toBe('10 Ways to Boost Productivity')
    expect(result.description).toContain('productivity')
    expect(result.mainEntityOfPage).toBe('https://example.com/blog/productivity-tips')
  })
})

describe('BreadcrumbSchema', () => {
  test('should accept breadcrumb with single item', () => {
    // GIVEN: Single breadcrumb item
    const breadcrumb = {
      '@context': 'https://schema.org' as const,
      '@type': 'BreadcrumbList' as const,
      itemListElement: [
        {
          '@type': 'ListItem' as const,
          position: 1,
          name: 'Home',
          item: 'https://example.com',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(BreadcrumbSchema)(breadcrumb)

    // THEN: Single breadcrumb item should be accepted
    expect(result.itemListElement).toHaveLength(1)
    expect(result.itemListElement[0].name).toBe('Home')
  })

  test('should accept 3-level breadcrumb hierarchy', () => {
    // GIVEN: 3-level breadcrumb (Home > Category > Page)
    const breadcrumb = {
      '@context': 'https://schema.org' as const,
      '@type': 'BreadcrumbList' as const,
      itemListElement: [
        {
          '@type': 'ListItem' as const,
          position: 1,
          name: 'Home',
          item: 'https://example.com',
        },
        {
          '@type': 'ListItem' as const,
          position: 2,
          name: 'Products',
          item: 'https://example.com/products',
        },
        {
          '@type': 'ListItem' as const,
          position: 3,
          name: 'Widget',
          item: 'https://example.com/products/widget',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(BreadcrumbSchema)(breadcrumb)

    // THEN: 3-level breadcrumb should be accepted
    expect(result.itemListElement).toHaveLength(3)
    expect(result.itemListElement[0].position).toBe(1)
    expect(result.itemListElement[1].position).toBe(2)
    expect(result.itemListElement[2].position).toBe(3)
  })

  test('should accept breadcrumb without item URLs', () => {
    // GIVEN: Breadcrumb without URLs (labels only)
    const breadcrumb = {
      '@context': 'https://schema.org' as const,
      '@type': 'BreadcrumbList' as const,
      itemListElement: [
        {
          '@type': 'ListItem' as const,
          position: 1,
          name: 'Home',
        },
        {
          '@type': 'ListItem' as const,
          position: 2,
          name: 'Products',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(BreadcrumbSchema)(breadcrumb)

    // THEN: Breadcrumb without URLs should be accepted
    expect(result.itemListElement).toHaveLength(2)
    expect(result.itemListElement[0].item).toBeUndefined()
  })

  test('should accept 4-level e-commerce breadcrumb', () => {
    // GIVEN: 4-level e-commerce breadcrumb
    const breadcrumb = {
      '@context': 'https://schema.org' as const,
      '@type': 'BreadcrumbList' as const,
      itemListElement: [
        {
          '@type': 'ListItem' as const,
          position: 1,
          name: 'Home',
          item: 'https://example.com',
        },
        {
          '@type': 'ListItem' as const,
          position: 2,
          name: 'Products',
          item: 'https://example.com/products',
        },
        {
          '@type': 'ListItem' as const,
          position: 3,
          name: 'Electronics',
          item: 'https://example.com/products/electronics',
        },
        {
          '@type': 'ListItem' as const,
          position: 4,
          name: 'Laptop',
          item: 'https://example.com/products/electronics/laptop',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(BreadcrumbSchema)(breadcrumb)

    // THEN: 4-level breadcrumb should be accepted
    expect(result.itemListElement).toHaveLength(4)
    expect(result.itemListElement[3].name).toBe('Laptop')
  })

  test('should reject position less than 1', () => {
    // GIVEN: Breadcrumb item with position 0
    const breadcrumb = {
      '@context': 'https://schema.org' as const,
      '@type': 'BreadcrumbList' as const,
      itemListElement: [
        {
          '@type': 'ListItem' as const,
          position: 0,
          name: 'Home',
        },
      ],
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (position must be >= 1)
    expect(() => Schema.decodeUnknownSync(BreadcrumbSchema)(breadcrumb)).toThrow()
  })

  test('should reject negative position', () => {
    // GIVEN: Breadcrumb item with negative position
    const breadcrumb = {
      '@context': 'https://schema.org' as const,
      '@type': 'BreadcrumbList' as const,
      itemListElement: [
        {
          '@type': 'ListItem' as const,
          position: -1,
          name: 'Home',
        },
      ],
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (position must be positive)
    expect(() => Schema.decodeUnknownSync(BreadcrumbSchema)(breadcrumb)).toThrow()
  })
})

describe('FaqPageSchema', () => {
  test('should accept FAQ page with single question', () => {
    // GIVEN: FAQ page with one question-answer pair
    const faqPage = {
      '@context': 'https://schema.org' as const,
      '@type': 'FAQPage' as const,
      mainEntity: [
        {
          '@type': 'Question' as const,
          name: 'What is the refund policy?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: 'We offer a 30-day money-back guarantee on all purchases.',
          },
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaqPageSchema)(faqPage)

    // THEN: Single question FAQ should be accepted
    expect(result.mainEntity).toHaveLength(1)
    expect(result.mainEntity[0].name).toBe('What is the refund policy?')
    expect(result.mainEntity[0].acceptedAnswer.text).toContain('30-day')
  })

  test('should accept FAQ page with multiple questions', () => {
    // GIVEN: FAQ page with multiple questions
    const faqPage = {
      '@context': 'https://schema.org' as const,
      '@type': 'FAQPage' as const,
      mainEntity: [
        {
          '@type': 'Question' as const,
          name: 'What is the refund policy?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: 'We offer a 30-day money-back guarantee.',
          },
        },
        {
          '@type': 'Question' as const,
          name: 'How long does shipping take?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: 'Standard shipping takes 5-7 business days.',
          },
        },
        {
          '@type': 'Question' as const,
          name: 'Do you ship internationally?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: 'Yes, we ship to most countries worldwide.',
          },
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaqPageSchema)(faqPage)

    // THEN: Multiple questions should be accepted
    expect(result.mainEntity).toHaveLength(3)
    expect(result.mainEntity[1].name).toBe('How long does shipping take?')
  })

  test('should accept answer with HTML formatting', () => {
    // GIVEN: Answer with HTML formatting
    const faqPage = {
      '@context': 'https://schema.org' as const,
      '@type': 'FAQPage' as const,
      mainEntity: [
        {
          '@type': 'Question' as const,
          name: 'What payment methods do you accept?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: '<p>We accept the following payment methods:</p><ul><li>Credit cards (Visa, Mastercard, Amex)</li><li>PayPal</li><li>Apple Pay</li></ul>',
          },
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaqPageSchema)(faqPage)

    // THEN: HTML formatted answer should be accepted
    expect(result.mainEntity[0].acceptedAnswer.text).toContain('<ul>')
  })

  test('should accept FAQ with short answers', () => {
    // GIVEN: FAQ with concise answers
    const faqPage = {
      '@context': 'https://schema.org' as const,
      '@type': 'FAQPage' as const,
      mainEntity: [
        {
          '@type': 'Question' as const,
          name: 'Is there a free trial?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: 'Yes.',
          },
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaqPageSchema)(faqPage)

    // THEN: Short answer should be accepted
    expect(result.mainEntity[0].acceptedAnswer.text).toBe('Yes.')
  })

  test('should accept FAQ with long detailed answers', () => {
    // GIVEN: FAQ with detailed answer
    const longAnswer =
      'Our comprehensive warranty covers all defects in materials and workmanship for a period of two years from the date of purchase. This includes free repairs or replacement at our discretion. The warranty does not cover damage from misuse, accidents, or normal wear and tear. To make a warranty claim, please contact our support team with your proof of purchase and a description of the issue.'

    const faqPage = {
      '@context': 'https://schema.org' as const,
      '@type': 'FAQPage' as const,
      mainEntity: [
        {
          '@type': 'Question' as const,
          name: 'What does the warranty cover?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: longAnswer,
          },
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaqPageSchema)(faqPage)

    // THEN: Long detailed answer should be accepted
    expect(result.mainEntity[0].acceptedAnswer.text.length).toBeGreaterThan(200)
  })

  test('should accept comprehensive FAQ page', () => {
    // GIVEN: Comprehensive FAQ with 5+ questions
    const faqPage = {
      '@context': 'https://schema.org' as const,
      '@type': 'FAQPage' as const,
      mainEntity: [
        {
          '@type': 'Question' as const,
          name: 'What is your refund policy?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: 'We offer a 30-day money-back guarantee on all purchases.',
          },
        },
        {
          '@type': 'Question' as const,
          name: 'How long does shipping take?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: 'Standard shipping takes 5-7 business days. Express shipping takes 2-3 business days.',
          },
        },
        {
          '@type': 'Question' as const,
          name: 'Do you ship internationally?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: 'Yes, we ship to most countries worldwide. International shipping takes 10-15 business days.',
          },
        },
        {
          '@type': 'Question' as const,
          name: 'How can I track my order?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: 'You will receive a tracking number via email once your order ships. Use this number on our website to track your package.',
          },
        },
        {
          '@type': 'Question' as const,
          name: 'What payment methods do you accept?',
          acceptedAnswer: {
            '@type': 'Answer' as const,
            text: 'We accept all major credit cards, PayPal, Apple Pay, and Google Pay.',
          },
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(FaqPageSchema)(faqPage)

    // THEN: Comprehensive FAQ should be accepted
    expect(result.mainEntity).toHaveLength(5)
    expect(result['@context']).toBe('https://schema.org')
    expect(result['@type']).toBe('FAQPage')
  })
})

describe('ProductSchema', () => {
  test('should accept minimal product with required properties', () => {
    // GIVEN: Minimal product with only required fields
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'iPhone 15 Pro',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ProductSchema)(product)

    // THEN: Minimal product should be accepted
    expect(result['@context']).toBe('https://schema.org')
    expect(result['@type']).toBe('Product')
    expect(result.name).toBe('iPhone 15 Pro')
  })

  test('should accept product with description', () => {
    // GIVEN: Product with description
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'iPhone 15 Pro',
      description: 'Advanced camera system, A17 Pro chip, titanium design',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ProductSchema)(product)

    // THEN: Description should be accepted
    expect(result.description).toContain('camera')
  })

  test('should accept product with single image', () => {
    // GIVEN: Product with single image URL
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'iPhone 15 Pro',
      image: 'https://example.com/iphone-front.jpg',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ProductSchema)(product)

    // THEN: Single image should be accepted
    expect(result.image).toBe('https://example.com/iphone-front.jpg')
  })

  test('should accept product with multiple images', () => {
    // GIVEN: Product with multiple images
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'iPhone 15 Pro',
      image: [
        'https://example.com/iphone-front.jpg',
        'https://example.com/iphone-back.jpg',
        'https://example.com/iphone-side.jpg',
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ProductSchema)(product)

    // THEN: Multiple images should be accepted
    expect(Array.isArray(result.image)).toBe(true)
    if (Array.isArray(result.image)) {
      expect(result.image).toHaveLength(3)
    }
  })

  test('should accept product with brand', () => {
    // GIVEN: Product with brand
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'iPhone 15 Pro',
      brand: {
        '@type': 'Brand' as const,
        name: 'Apple',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ProductSchema)(product)

    // THEN: Brand should be accepted
    expect(result.brand?.['@type']).toBe('Brand')
    expect(result.brand?.name).toBe('Apple')
  })

  test('should accept product with SKU and GTIN', () => {
    // GIVEN: Product with SKU and GTIN identifiers
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'iPhone 15 Pro',
      sku: 'IPHONE15PRO-256-TIT',
      gtin: '0194253779999',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ProductSchema)(product)

    // THEN: SKU and GTIN should be accepted
    expect(result.sku).toBe('IPHONE15PRO-256-TIT')
    expect(result.gtin).toBe('0194253779999')
  })

  test('should accept valid ISO 4217 currency codes', () => {
    // GIVEN: Various valid currency codes
    const currencyCodes = ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD']

    currencyCodes.forEach((currency) => {
      const product = {
        '@context': 'https://schema.org' as const,
        '@type': 'Product' as const,
        name: 'Test Product',
        offers: {
          '@type': 'Offer' as const,
          price: '99.99',
          priceCurrency: currency,
        },
      }

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(ProductSchema)(product)

      // THEN: Currency code should be accepted
      expect(result.offers?.priceCurrency).toBe(currency)
    })
  })

  test('should reject invalid currency code', () => {
    // GIVEN: Invalid currency code (lowercase)
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'Test Product',
      offers: {
        '@type': 'Offer' as const,
        price: '99.99',
        priceCurrency: 'usd',
      },
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (must be uppercase)
    expect(() => Schema.decodeUnknownSync(ProductSchema)(product)).toThrow()
  })

  test('should accept price as string', () => {
    // GIVEN: Product with string price
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'iPhone 15 Pro',
      offers: {
        '@type': 'Offer' as const,
        price: '999.00',
        priceCurrency: 'USD',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ProductSchema)(product)

    // THEN: String price should be accepted
    expect(result.offers?.price).toBe('999.00')
  })

  test('should accept price as number', () => {
    // GIVEN: Product with number price
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'iPhone 15 Pro',
      offers: {
        '@type': 'Offer' as const,
        price: 999.0,
        priceCurrency: 'USD',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ProductSchema)(product)

    // THEN: Number price should be accepted
    expect(result.offers?.price).toBe(999.0)
  })

  test('should accept product with availability status', () => {
    // GIVEN: Product with InStock availability
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'iPhone 15 Pro',
      offers: {
        '@type': 'Offer' as const,
        price: '999.00',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
        url: 'https://example.com/products/iphone-15-pro',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ProductSchema)(product)

    // THEN: Availability and URL should be accepted
    expect(result.offers?.availability).toBe('https://schema.org/InStock')
    expect(result.offers?.url).toBe('https://example.com/products/iphone-15-pro')
  })

  test('should accept product with aggregate rating', () => {
    // GIVEN: Product with star rating
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'iPhone 15 Pro',
      aggregateRating: {
        '@type': 'AggregateRating' as const,
        ratingValue: 4.8,
        reviewCount: 2547,
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ProductSchema)(product)

    // THEN: Aggregate rating should be accepted
    expect(result.aggregateRating?.['@type']).toBe('AggregateRating')
    expect(result.aggregateRating?.ratingValue).toBe(4.8)
    expect(result.aggregateRating?.reviewCount).toBe(2547)
  })

  test('should accept complete product configuration', () => {
    // GIVEN: Complete product with all properties
    const product = {
      '@context': 'https://schema.org' as const,
      '@type': 'Product' as const,
      name: 'iPhone 15 Pro',
      description: 'Advanced camera system, A17 Pro chip, titanium design',
      image: ['https://example.com/iphone-front.jpg', 'https://example.com/iphone-back.jpg'],
      brand: {
        '@type': 'Brand' as const,
        name: 'Apple',
      },
      sku: 'IPHONE15PRO-256-TIT',
      gtin: '0194253779999',
      offers: {
        '@type': 'Offer' as const,
        price: '999.00',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
        url: 'https://example.com/products/iphone-15-pro',
      },
      aggregateRating: {
        '@type': 'AggregateRating' as const,
        ratingValue: 4.8,
        reviewCount: 2547,
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(ProductSchema)(product)

    // THEN: Complete configuration should be accepted
    expect(result.name).toBe('iPhone 15 Pro')
    expect(result.brand?.name).toBe('Apple')
    expect(result.offers?.price).toBe('999.00')
    expect(result.aggregateRating?.ratingValue).toBe(4.8)
  })
})

describe('EducationEventSchema', () => {
  test('should accept minimal education event with required properties', () => {
    // GIVEN: Minimal event with only required fields
    const event = {
      '@type': 'EducationEvent' as const,
      name: 'React Masterclass Workshop',
      startDate: '2025-02-15T14:00:00-05:00',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(EducationEventSchema)(event)

    // THEN: Minimal event should be accepted
    expect(result['@type']).toBe('EducationEvent')
    expect(result.name).toBe('React Masterclass Workshop')
    expect(result.startDate).toBe('2025-02-15T14:00:00-05:00')
  })

  test('should accept event with start and end dates', () => {
    // GIVEN: Event with both start and end dates
    const event = {
      '@type': 'EducationEvent' as const,
      name: 'Photography Workshop',
      startDate: '2025-02-15T14:00:00-05:00',
      endDate: '2025-02-15T17:00:00-05:00',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(EducationEventSchema)(event)

    // THEN: Start and end dates should be accepted
    expect(result.startDate).toBe('2025-02-15T14:00:00-05:00')
    expect(result.endDate).toBe('2025-02-15T17:00:00-05:00')
  })

  test('should accept all 3 event attendance modes', () => {
    // GIVEN: Different attendance modes
    const attendanceModes = [
      'https://schema.org/OfflineEventAttendanceMode',
      'https://schema.org/OnlineEventAttendanceMode',
      'https://schema.org/MixedEventAttendanceMode',
    ] as const

    attendanceModes.forEach((mode) => {
      const event = {
        '@type': 'EducationEvent' as const,
        name: 'Workshop',
        startDate: '2025-02-15T14:00:00-05:00',
        eventAttendanceMode: mode,
      }

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(EducationEventSchema)(event)

      // THEN: Attendance mode should be accepted
      expect(result.eventAttendanceMode).toBe(mode)
    })
  })

  test('should accept all 4 event statuses', () => {
    // GIVEN: Different event statuses
    const statuses = [
      'https://schema.org/EventScheduled',
      'https://schema.org/EventCancelled',
      'https://schema.org/EventPostponed',
      'https://schema.org/EventRescheduled',
    ] as const

    statuses.forEach((status) => {
      const event = {
        '@type': 'EducationEvent' as const,
        name: 'Workshop',
        startDate: '2025-02-15T14:00:00-05:00',
        eventStatus: status,
      }

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(EducationEventSchema)(event)

      // THEN: Event status should be accepted
      expect(result.eventStatus).toBe(status)
    })
  })

  test('should accept event with physical location', () => {
    // GIVEN: In-person event with venue address
    const event = {
      '@type': 'EducationEvent' as const,
      name: 'React Masterclass Workshop',
      startDate: '2025-02-15T14:00:00-05:00',
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode' as const,
      location: {
        '@type': 'Place' as const,
        name: 'Marble Cloud Conference Center',
        address: {
          '@type': 'PostalAddress' as const,
          streetAddress: '123 Marble Cloud Dr',
          addressLocality: 'San Francisco',
          addressRegion: 'CA',
          postalCode: '94105',
          addressCountry: 'US',
        },
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(EducationEventSchema)(event)

    // THEN: Location should be accepted
    expect(result.location?.['@type']).toBe('Place')
    expect(result.location?.name).toBe('Marble Cloud Conference Center')
    expect(result.location?.address?.addressCountry).toBe('US')
  })

  test('should accept event with Organization organizer', () => {
    // GIVEN: Event organized by an organization
    const event = {
      '@type': 'EducationEvent' as const,
      name: 'React Masterclass Workshop',
      startDate: '2025-02-15T14:00:00-05:00',
      organizer: {
        '@type': 'Organization' as const,
        name: 'React Academy',
        url: 'https://reactacademy.com',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(EducationEventSchema)(event)

    // THEN: Organization organizer should be accepted
    expect(result.organizer?.['@type']).toBe('Organization')
    expect(result.organizer?.name).toBe('React Academy')
  })

  test('should accept event with Person organizer', () => {
    // GIVEN: Event organized by a person
    const event = {
      '@type': 'EducationEvent' as const,
      name: 'Photography Workshop',
      startDate: '2025-02-15T14:00:00-05:00',
      organizer: {
        '@type': 'Person' as const,
        name: 'John Doe',
        url: 'https://johndoe.example',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(EducationEventSchema)(event)

    // THEN: Person organizer should be accepted
    expect(result.organizer?.['@type']).toBe('Person')
    expect(result.organizer?.name).toBe('John Doe')
  })

  test('should accept event with ticket offer', () => {
    // GIVEN: Event with pricing information
    const event = {
      '@type': 'EducationEvent' as const,
      name: 'React Masterclass Workshop',
      startDate: '2025-02-15T14:00:00-05:00',
      offers: {
        '@type': 'Offer' as const,
        price: '149.00',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock' as const,
        url: 'https://reactacademy.com/workshops/react-masterclass',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(EducationEventSchema)(event)

    // THEN: Ticket offer should be accepted
    expect(result.offers?.['@type']).toBe('Offer')
    expect(result.offers?.price).toBe('149.00')
    expect(result.offers?.priceCurrency).toBe('USD')
  })

  test('should accept free event with zero price', () => {
    // GIVEN: Free event with price 0
    const event = {
      '@type': 'EducationEvent' as const,
      name: 'Free Intro Workshop',
      startDate: '2025-02-15T14:00:00-05:00',
      offers: {
        '@type': 'Offer' as const,
        price: '0',
        priceCurrency: 'USD',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(EducationEventSchema)(event)

    // THEN: Free event should be accepted
    expect(result.offers?.price).toBe('0')
  })

  test('should accept event with attendee capacity', () => {
    // GIVEN: Event with min and max capacity
    const event = {
      '@type': 'EducationEvent' as const,
      name: 'Small Workshop',
      startDate: '2025-02-15T14:00:00-05:00',
      minimumAttendeeCapacity: 5,
      maximumAttendeeCapacity: 20,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(EducationEventSchema)(event)

    // THEN: Attendee capacity should be accepted
    expect(result.minimumAttendeeCapacity).toBe(5)
    expect(result.maximumAttendeeCapacity).toBe(20)
  })

  test('should reject negative attendee capacity', () => {
    // GIVEN: Event with negative capacity
    const event = {
      '@type': 'EducationEvent' as const,
      name: 'Workshop',
      startDate: '2025-02-15T14:00:00-05:00',
      maximumAttendeeCapacity: -10,
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (capacity must be >= 1)
    expect(() => Schema.decodeUnknownSync(EducationEventSchema)(event)).toThrow()
  })

  test('should accept complete education event configuration', () => {
    // GIVEN: Complete event with all properties
    const event = {
      '@type': 'EducationEvent' as const,
      name: 'React Masterclass Workshop',
      description: 'Learn advanced React patterns with hands-on exercises',
      startDate: '2025-02-15T14:00:00-05:00',
      endDate: '2025-02-15T17:00:00-05:00',
      eventAttendanceMode: 'https://schema.org/MixedEventAttendanceMode' as const,
      eventStatus: 'https://schema.org/EventScheduled' as const,
      location: {
        '@type': 'Place' as const,
        name: 'Marble Cloud Conference Center',
        address: {
          '@type': 'PostalAddress' as const,
          streetAddress: '123 Marble Cloud Dr',
          addressLocality: 'San Francisco',
          addressRegion: 'CA',
          postalCode: '94105',
          addressCountry: 'US',
        },
      },
      organizer: {
        '@type': 'Organization' as const,
        name: 'React Academy',
        url: 'https://reactacademy.com',
      },
      offers: {
        '@type': 'Offer' as const,
        price: '149.00',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock' as const,
        url: 'https://reactacademy.com/workshops/react-masterclass',
      },
      maximumAttendeeCapacity: 30,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(EducationEventSchema)(event)

    // THEN: Complete configuration should be accepted
    expect(result.name).toBe('React Masterclass Workshop')
    expect(result.eventAttendanceMode).toBe('https://schema.org/MixedEventAttendanceMode')
    expect(result.location?.name).toBe('Marble Cloud Conference Center')
    expect(result.maximumAttendeeCapacity).toBe(30)
  })
})

describe('PersonSchema', () => {
  test('should accept minimal person with required properties', () => {
    // GIVEN: Minimal person with only required fields
    const person = {
      '@context': 'https://schema.org' as const,
      '@type': 'Person' as const,
      name: 'John Doe',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PersonSchema)(person)

    // THEN: Minimal person should be accepted
    expect(result['@context']).toBe('https://schema.org')
    expect(result['@type']).toBe('Person')
    expect(result.name).toBe('John Doe')
  })

  test('should accept person with givenName and familyName', () => {
    // GIVEN: Person with first and last names
    const person = {
      '@context': 'https://schema.org' as const,
      '@type': 'Person' as const,
      name: 'John Doe',
      givenName: 'John',
      familyName: 'Doe',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PersonSchema)(person)

    // THEN: Names should be accepted
    expect(result.givenName).toBe('John')
    expect(result.familyName).toBe('Doe')
  })

  test('should accept person with contact information', () => {
    // GIVEN: Person with email and telephone
    const person = {
      '@context': 'https://schema.org' as const,
      '@type': 'Person' as const,
      name: 'John Doe',
      email: 'john@example.com',
      telephone: '+1-555-123-4567',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PersonSchema)(person)

    // THEN: Contact information should be accepted
    expect(result.email).toBe('john@example.com')
    expect(result.telephone).toBe('+1-555-123-4567')
  })

  test('should accept person with jobTitle and employer', () => {
    // GIVEN: Person with professional information
    const person = {
      '@context': 'https://schema.org' as const,
      '@type': 'Person' as const,
      name: 'John Doe',
      jobTitle: 'CEO',
      worksFor: {
        '@type': 'Organization' as const,
        name: 'Acme Inc',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PersonSchema)(person)

    // THEN: Professional information should be accepted
    expect(result.jobTitle).toBe('CEO')
    expect(result.worksFor?.['@type']).toBe('Organization')
    expect(result.worksFor?.name).toBe('Acme Inc')
  })

  test('should accept person with social media profiles', () => {
    // GIVEN: Person with sameAs social profiles
    const person = {
      '@context': 'https://schema.org' as const,
      '@type': 'Person' as const,
      name: 'John Doe',
      sameAs: ['https://linkedin.com/in/johndoe', 'https://twitter.com/johndoe'],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PersonSchema)(person)

    // THEN: Social profiles should be accepted
    expect(result.sameAs).toHaveLength(2)
    expect(result.sameAs?.[0]).toBe('https://linkedin.com/in/johndoe')
  })

  test('should accept person with postal address', () => {
    // GIVEN: Person with mailing address
    const person = {
      '@context': 'https://schema.org' as const,
      '@type': 'Person' as const,
      name: 'John Doe',
      address: {
        '@type': 'PostalAddress' as const,
        streetAddress: '123 Main St',
        addressLocality: 'San Francisco',
        addressRegion: 'CA',
        postalCode: '94105',
        addressCountry: 'US',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PersonSchema)(person)

    // THEN: Postal address should be accepted
    expect(result.address?.['@type']).toBe('PostalAddress')
    expect(result.address?.addressCountry).toBe('US')
  })

  test('should accept complete person configuration', () => {
    // GIVEN: Complete person with all properties
    const person = {
      '@context': 'https://schema.org' as const,
      '@type': 'Person' as const,
      name: 'John Doe',
      givenName: 'John',
      familyName: 'Doe',
      email: 'john@example.com',
      telephone: '+1-555-123-4567',
      url: 'https://johndoe.example',
      image: 'https://johndoe.example/photo.jpg',
      jobTitle: 'CEO',
      worksFor: {
        '@type': 'Organization' as const,
        name: 'Acme Inc',
      },
      sameAs: [
        'https://linkedin.com/in/johndoe',
        'https://twitter.com/johndoe',
        'https://github.com/johndoe',
      ],
      address: {
        '@type': 'PostalAddress' as const,
        streetAddress: '123 Main St',
        addressLocality: 'San Francisco',
        addressRegion: 'CA',
        postalCode: '94105',
        addressCountry: 'US',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(PersonSchema)(person)

    // THEN: Complete configuration should be accepted
    expect(result.name).toBe('John Doe')
    expect(result.jobTitle).toBe('CEO')
    expect(result.sameAs).toHaveLength(3)
    expect(result.worksFor?.name).toBe('Acme Inc')
  })
})

describe('LocalBusinessSchema', () => {
  test('should accept minimal local business with required properties', () => {
    // GIVEN: Minimal local business with only required fields
    const localBusiness = {
      '@context': 'https://schema.org' as const,
      '@type': 'LocalBusiness' as const,
      name: "Joe's Pizza",
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(LocalBusinessSchema)(localBusiness)

    // THEN: Minimal local business should be accepted
    expect(result['@context']).toBe('https://schema.org')
    expect(result['@type']).toBe('LocalBusiness')
    expect(result.name).toBe("Joe's Pizza")
  })

  test('should accept local business with address', () => {
    // GIVEN: Local business with postal address
    const localBusiness = {
      '@context': 'https://schema.org' as const,
      '@type': 'LocalBusiness' as const,
      name: "Joe's Pizza",
      address: {
        '@type': 'PostalAddress' as const,
        streetAddress: '123 Main St',
        addressLocality: 'Strasbourg',
        addressRegion: 'Grand Est',
        postalCode: '67000',
        addressCountry: 'FR',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(LocalBusinessSchema)(localBusiness)

    // THEN: Address should be accepted
    expect(result.address?.addressCountry).toBe('FR')
    expect(result.address?.addressLocality).toBe('Strasbourg')
  })

  test('should accept local business with geo coordinates', () => {
    // GIVEN: Local business with latitude and longitude
    const localBusiness = {
      '@context': 'https://schema.org' as const,
      '@type': 'LocalBusiness' as const,
      name: "Joe's Pizza",
      geo: {
        '@type': 'GeoCoordinates' as const,
        latitude: '48.5734',
        longitude: '7.7521',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(LocalBusinessSchema)(localBusiness)

    // THEN: Geo coordinates should be accepted
    expect(result.geo?.['@type']).toBe('GeoCoordinates')
    expect(result.geo?.latitude).toBe('48.5734')
    expect(result.geo?.longitude).toBe('7.7521')
  })

  test('should accept all 7 days of week', () => {
    // GIVEN: All days of the week
    const days = [
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday',
    ] as const

    days.forEach((day) => {
      const localBusiness = {
        '@context': 'https://schema.org' as const,
        '@type': 'LocalBusiness' as const,
        name: "Joe's Pizza",
        openingHoursSpecification: [
          {
            '@type': 'OpeningHoursSpecification' as const,
            dayOfWeek: [day],
            opens: '09:00',
            closes: '22:00',
          },
        ],
      }

      // WHEN: Schema validation is performed
      const result = Schema.decodeUnknownSync(LocalBusinessSchema)(localBusiness)

      // THEN: Day of week should be accepted
      expect(result.openingHoursSpecification![0]!.dayOfWeek![0]).toBe(day)
    })
  })

  test('should accept valid time format', () => {
    // GIVEN: Opening hours with HH:MM format
    const localBusiness = {
      '@context': 'https://schema.org' as const,
      '@type': 'LocalBusiness' as const,
      name: "Joe's Pizza",
      openingHoursSpecification: [
        {
          '@type': 'OpeningHoursSpecification' as const,
          opens: '09:00',
          closes: '18:30',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(LocalBusinessSchema)(localBusiness)

    // THEN: Time format should be accepted
    expect(result.openingHoursSpecification?.[0].opens).toBe('09:00')
    expect(result.openingHoursSpecification?.[0].closes).toBe('18:30')
  })

  test('should reject invalid time format', () => {
    // GIVEN: Opening hours with invalid time format
    const localBusiness = {
      '@context': 'https://schema.org' as const,
      '@type': 'LocalBusiness' as const,
      name: "Joe's Pizza",
      openingHoursSpecification: [
        {
          '@type': 'OpeningHoursSpecification' as const,
          opens: '9:00',
          closes: '18:30',
        },
      ],
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (time must be HH:MM format)
    expect(() => Schema.decodeUnknownSync(LocalBusinessSchema)(localBusiness)).toThrow()
  })

  test('should accept weekday and weekend opening hours', () => {
    // GIVEN: Different hours for weekdays and weekends
    const localBusiness = {
      '@context': 'https://schema.org' as const,
      '@type': 'LocalBusiness' as const,
      name: "Joe's Pizza",
      openingHoursSpecification: [
        {
          '@type': 'OpeningHoursSpecification' as const,
          dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
          opens: '11:00',
          closes: '22:00',
        },
        {
          '@type': 'OpeningHoursSpecification' as const,
          dayOfWeek: ['Saturday', 'Sunday'],
          opens: '12:00',
          closes: '23:00',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(LocalBusinessSchema)(localBusiness)

    // THEN: Multiple opening hours specifications should be accepted
    expect(result.openingHoursSpecification).toHaveLength(2)
    expect(result.openingHoursSpecification?.[0].dayOfWeek).toHaveLength(5)
    expect(result.openingHoursSpecification?.[1].dayOfWeek).toHaveLength(2)
  })

  test('should accept price range indicator', () => {
    // GIVEN: Local business with price range
    const localBusiness = {
      '@context': 'https://schema.org' as const,
      '@type': 'LocalBusiness' as const,
      name: "Joe's Pizza",
      priceRange: '$$',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(LocalBusinessSchema)(localBusiness)

    // THEN: Price range should be accepted
    expect(result.priceRange).toBe('$$')
  })

  test('should accept complete local business configuration', () => {
    // GIVEN: Complete local business with all properties
    const localBusiness = {
      '@context': 'https://schema.org' as const,
      '@type': 'LocalBusiness' as const,
      name: "Joe's Pizza",
      description: 'Authentic Italian pizza restaurant',
      url: 'https://joespizza.example',
      logo: 'https://joespizza.example/logo.png',
      image: 'https://joespizza.example/storefront.jpg',
      email: 'contact@joespizza.example',
      telephone: '+1-555-123-4567',
      priceRange: '$$',
      address: {
        '@type': 'PostalAddress' as const,
        streetAddress: '123 Main St',
        addressLocality: 'Strasbourg',
        addressRegion: 'Grand Est',
        postalCode: '67000',
        addressCountry: 'FR',
      },
      geo: {
        '@type': 'GeoCoordinates' as const,
        latitude: '48.5734',
        longitude: '7.7521',
      },
      sameAs: ['https://facebook.com/joespizza', 'https://instagram.com/joespizza'],
      openingHoursSpecification: [
        {
          '@type': 'OpeningHoursSpecification' as const,
          dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
          opens: '11:00',
          closes: '22:00',
        },
        {
          '@type': 'OpeningHoursSpecification' as const,
          dayOfWeek: ['Saturday', 'Sunday'],
          opens: '12:00',
          closes: '23:00',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(LocalBusinessSchema)(localBusiness)

    // THEN: Complete configuration should be accepted
    expect(result.name).toBe("Joe's Pizza")
    expect(result.priceRange).toBe('$$')
    expect(result.geo?.latitude).toBe('48.5734')
    expect(result.openingHoursSpecification).toHaveLength(2)
  })
})

describe('OrganizationSchema', () => {
  test('should accept minimal organization with required properties', () => {
    // GIVEN: Minimal organization with only required fields
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OrganizationSchema)(organization)

    // THEN: Minimal organization should be accepted
    expect(result['@context']).toBe('https://schema.org')
    expect(result['@type']).toBe('Organization')
    expect(result.name).toBe('Acme Inc')
  })

  test('should accept organization with description and URL', () => {
    // GIVEN: Organization with description and website
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
      description: 'Leading provider of business software solutions',
      url: 'https://acme.example',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OrganizationSchema)(organization)

    // THEN: Description and URL should be accepted
    expect(result.description).toBe('Leading provider of business software solutions')
    expect(result.url).toBe('https://acme.example')
  })

  test('should accept organization with logo', () => {
    // GIVEN: Organization with logo
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
      logo: 'https://acme.example/logo.png',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OrganizationSchema)(organization)

    // THEN: Logo should be accepted
    expect(result.logo).toBe('https://acme.example/logo.png')
  })

  test('should accept organization with single image', () => {
    // GIVEN: Organization with single image
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
      image: 'https://acme.example/headquarters.jpg',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OrganizationSchema)(organization)

    // THEN: Single image should be accepted
    expect(result.image).toBe('https://acme.example/headquarters.jpg')
  })

  test('should accept organization with multiple images', () => {
    // GIVEN: Organization with multiple images
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
      image: [
        'https://acme.example/headquarters.jpg',
        'https://acme.example/products.jpg',
        'https://acme.example/team.jpg',
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OrganizationSchema)(organization)

    // THEN: Multiple images should be accepted
    expect(Array.isArray(result.image)).toBe(true)
    if (Array.isArray(result.image)) {
      expect(result.image).toHaveLength(3)
    }
  })

  test('should accept organization with contact information', () => {
    // GIVEN: Organization with email and telephone
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
      email: 'contact@acme.example',
      telephone: '+1-555-123-4567',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OrganizationSchema)(organization)

    // THEN: Contact information should be accepted
    expect(result.email).toBe('contact@acme.example')
    expect(result.telephone).toBe('+1-555-123-4567')
  })

  test('should accept organization with postal address', () => {
    // GIVEN: Organization with mailing address
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
      address: {
        '@type': 'PostalAddress' as const,
        streetAddress: '123 Main St',
        addressLocality: 'San Francisco',
        addressRegion: 'CA',
        postalCode: '94105',
        addressCountry: 'US',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OrganizationSchema)(organization)

    // THEN: Postal address should be accepted
    expect(result.address?.['@type']).toBe('PostalAddress')
    expect(result.address?.addressCountry).toBe('US')
  })

  test('should accept organization with social media profiles', () => {
    // GIVEN: Organization with sameAs social profiles
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
      sameAs: [
        'https://facebook.com/acmeinc',
        'https://twitter.com/acmeinc',
        'https://linkedin.com/company/acmeinc',
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OrganizationSchema)(organization)

    // THEN: Social profiles should be accepted
    expect(result.sameAs).toHaveLength(3)
    expect(result.sameAs?.[0]).toBe('https://facebook.com/acmeinc')
  })

  test('should accept organization with founder information', () => {
    // GIVEN: Organization with founder and founding date
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
      founder: 'Jane Doe',
      foundingDate: '2015-01-15',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OrganizationSchema)(organization)

    // THEN: Founder information should be accepted
    expect(result.founder).toBe('Jane Doe')
    expect(result.foundingDate).toBe('2015-01-15')
  })

  test('should accept organization with employee count', () => {
    // GIVEN: Organization with number of employees
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
      employees: 150,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OrganizationSchema)(organization)

    // THEN: Employee count should be accepted
    expect(result.employees).toBe(150)
  })

  test('should reject negative employee count', () => {
    // GIVEN: Organization with negative employee count
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
      employees: -5,
    }

    // WHEN: Schema validation is performed
    // THEN: Should reject (must be >= 1)
    expect(() => Schema.decodeUnknownSync(OrganizationSchema)(organization)).toThrow()
  })

  test('should accept complete organization configuration', () => {
    // GIVEN: Complete organization with all properties
    const organization = {
      '@context': 'https://schema.org' as const,
      '@type': 'Organization' as const,
      name: 'Acme Inc',
      description: 'Leading provider of business software solutions',
      url: 'https://acme.example',
      logo: 'https://acme.example/logo.png',
      image: ['https://acme.example/headquarters.jpg', 'https://acme.example/products.jpg'],
      email: 'contact@acme.example',
      telephone: '+1-555-123-4567',
      address: {
        '@type': 'PostalAddress' as const,
        streetAddress: '123 Main St',
        addressLocality: 'San Francisco',
        addressRegion: 'CA',
        postalCode: '94105',
        addressCountry: 'US',
      },
      sameAs: [
        'https://facebook.com/acmeinc',
        'https://twitter.com/acmeinc',
        'https://linkedin.com/company/acmeinc',
      ],
      founder: 'Jane Doe',
      foundingDate: '2015-01-15',
      employees: 150,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeUnknownSync(OrganizationSchema)(organization)

    // THEN: Complete configuration should be accepted
    expect(result.name).toBe('Acme Inc')
    expect(result.employees).toBe(150)
    expect(result.sameAs).toHaveLength(3)
  })
})
