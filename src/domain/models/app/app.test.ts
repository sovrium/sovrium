/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema, type App } from './app'

/** One approval step, placed at each depth by the helpers below. */
const askFinance = {
  name: 'askFinance',
  type: 'approval',
  operator: 'request',
  props: { approvers: 'all-admins', message: 'Approve the claim?' },
}
const inLoop = (actions: readonly unknown[]) => [
  {
    name: 'eachClaim',
    type: 'loop',
    operator: 'each',
    props: { items: '{{trigger.data.claims}}', maxIterations: 5, actions },
  },
]
const inBranch = (actions: readonly unknown[]) => [
  {
    name: 'byAmount',
    type: 'path',
    operator: 'branch',
    props: {
      mode: 'first-match',
      paths: [
        {
          name: 'large',
          condition: {
            conditions: [{ field: '{{trigger.data.amount}}', operator: 'greaterThan', value: 5 }],
          },
          actions,
        },
        {
          name: 'small',
          condition: {
            conditions: [
              { field: '{{trigger.data.amount}}', operator: 'lessThanOrEqual', value: 5 },
            ],
          },
          actions: [
            {
              name: 'noteSmallClaim',
              type: 'code',
              operator: 'runTypescript',
              props: { code: 'async function execute() { return {} }' },
            },
          ],
        },
      ],
    },
  },
]
const claimsApp = (actions: readonly unknown[], withAuth: boolean) => ({
  name: 'expense-claims',
  ...(withAuth ? { auth: { strategies: [{ type: 'emailAndPassword' }] } } : {}),
  automations: [{ name: 'review', trigger: { type: 'webhook', method: 'POST' }, actions }],
})

/** The same approval, declared once as an `app.actions[]` template and reached by `$ref`. */
const templatedClaimsApp = (withAuth: boolean) => ({
  ...claimsApp([{ name: 'ask', type: 'ref', $ref: 'ask-finance' }], withAuth),
  actions: [{ name: 'ask-finance', action: inLoop([askFinance])[0] }],
})

describe('AppSchema', () => {
  describe('Valid applications - Name only', () => {
    test('should accept app with only name', () => {
      // GIVEN: An app configuration with only a name
      const app = {
        name: 'todo-app',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted without modification
      expect(result).toEqual({
        name: 'todo-app',
      })
    })

    test('should accept app with scoped name', () => {
      // GIVEN: An app configuration with scoped package name
      const app = {
        name: '@myorg/todo-app',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: '@myorg/todo-app',
      })
    })
  })

  describe('Valid applications - Name and optional properties', () => {
    test('should accept app with name and version', () => {
      // GIVEN: An app configuration with name and version
      const app = {
        name: 'todo-app',
        version: '1.0.0',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted with both properties
      expect(result).toEqual({
        name: 'todo-app',
        version: '1.0.0',
      })
    })

    test('should accept app with name and description', () => {
      // GIVEN: An app configuration with name and description
      const app = {
        name: 'todo-app',
        description: 'A simple todo list application',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted with both properties
      expect(result).toEqual({
        name: 'todo-app',
        description: 'A simple todo list application',
      })
    })

    test('should accept app with name, version, and description', () => {
      // GIVEN: An app configuration with all properties
      const app = {
        name: 'todo-app',
        version: '1.0.0',
        description: 'A simple todo list application',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted with all properties
      expect(result).toEqual({
        name: 'todo-app',
        version: '1.0.0',
        description: 'A simple todo list application',
      })
    })

    test('should accept app with version in development', () => {
      // GIVEN: An app configuration with development version
      const app = {
        name: 'my-app',
        version: '0.1.0',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: 'my-app',
        version: '0.1.0',
      })
    })

    test('should accept app with pre-release version', () => {
      // GIVEN: An app configuration with pre-release version
      const app = {
        name: 'beta-app',
        version: '2.0.0-beta.1',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: 'beta-app',
        version: '2.0.0-beta.1',
      })
    })

    test('should accept app with build metadata', () => {
      // GIVEN: An app configuration with version containing build metadata
      const app = {
        name: 'ci-app',
        version: '1.0.0+build.123',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: 'ci-app',
        version: '1.0.0+build.123',
      })
    })

    test('should accept scoped app with complex version', () => {
      // GIVEN: A scoped app with pre-release and build metadata
      const app = {
        name: '@acme/product',
        version: '1.0.0-rc.1+build.456',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: '@acme/product',
        version: '1.0.0-rc.1+build.456',
      })
    })
  })

  describe('Invalid applications - Name validation', () => {
    test('should reject app with invalid name (uppercase)', () => {
      // GIVEN: An app with uppercase letters in name
      const invalidApp = {
        name: 'TodoApp',
        version: '1.0.0',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeSync(AppSchema)(invalidApp)
      }).toThrow()
    })

    test('should reject app with empty name', () => {
      // GIVEN: An app with empty name
      const invalidApp = {
        name: '',
        version: '1.0.0',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeSync(AppSchema)(invalidApp)
      }).toThrow()
    })

    test('should reject app with name containing spaces', () => {
      // GIVEN: An app with spaces in name
      const invalidApp = {
        name: 'my app',
        version: '1.0.0',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeSync(AppSchema)(invalidApp)
      }).toThrow()
    })

    test('should reject app with name exceeding 214 characters', () => {
      // GIVEN: An app with name exceeding maximum length
      const invalidApp = {
        name: 'a'.repeat(215),
        version: '1.0.0',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeSync(AppSchema)(invalidApp)
      }).toThrow()
    })
  })

  describe('Display name', () => {
    test('should accept a display name beside the identifier', () => {
      // GIVEN: an app whose people-facing name is not its identifier
      const app = { name: 'acme-crm', displayName: 'Acme CRM' }

      // WHEN: the app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: both are kept, and `name` is unchanged
      expect(result).toEqual({ name: 'acme-crm', displayName: 'Acme CRM' })
    })

    test('should reject a display name spanning two lines', () => {
      // GIVEN/WHEN/THEN: a display name is set on one line of chrome
      expect(() =>
        Schema.decodeSync(AppSchema)({ name: 'acme-crm', displayName: 'Acme\nCRM' })
      ).toThrow()
    })
  })

  describe('Invalid applications - Description validation', () => {
    test('should reject app with description containing line breaks (\\n)', () => {
      // GIVEN: An app with description containing unix line breaks
      const invalidApp = {
        name: 'my-app',
        description: 'First line\nSecond line',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeSync(AppSchema)(invalidApp)
      }).toThrow()
    })

    test('should reject app with description containing windows line breaks (\\r\\n)', () => {
      // GIVEN: An app with description containing windows line breaks
      const invalidApp = {
        name: 'my-app',
        description: 'First line\r\nSecond line',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeSync(AppSchema)(invalidApp)
      }).toThrow()
    })

    test('should reject app with description containing mac line breaks (\\r)', () => {
      // GIVEN: An app with description containing mac line breaks
      const invalidApp = {
        name: 'my-app',
        description: 'First line\rSecond line',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeSync(AppSchema)(invalidApp)
      }).toThrow()
    })

    test('should provide helpful error for description with line breaks', () => {
      // GIVEN: An app with multi-line description
      const invalidApp = {
        name: 'my-app',
        description: 'Line 1\nLine 2',
      }

      // WHEN: The app is validated against the schema
      try {
        Schema.decodeSync(AppSchema)(invalidApp)
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        // THEN: Error should mention line breaks
        expect(error).toBeInstanceOf(Schema.SchemaError)
        const message = String(error)
        expect(message).toContain('single line')
        expect(message).toContain('line breaks')
      }
    })
  })

  describe('Invalid applications - Version validation', () => {
    test('should reject app with invalid version (leading zeros)', () => {
      // GIVEN: An app with version containing leading zeros
      const invalidApp = {
        name: 'my-app',
        version: '01.0.0',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeSync(AppSchema)(invalidApp)
      }).toThrow()
    })

    test('should reject app with incomplete version', () => {
      // GIVEN: An app with incomplete version (missing patch)
      const invalidApp = {
        name: 'my-app',
        version: '1.0',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeSync(AppSchema)(invalidApp)
      }).toThrow()
    })

    test('should reject app with non-numeric version components', () => {
      // GIVEN: An app with non-numeric version components
      const invalidApp = {
        name: 'my-app',
        version: '1.x.0',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeSync(AppSchema)(invalidApp)
      }).toThrow()
    })

    test('should reject app with version containing spaces', () => {
      // GIVEN: An app with spaces in version
      const invalidApp = {
        name: 'my-app',
        version: '1.0.0 beta',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeSync(AppSchema)(invalidApp)
      }).toThrow()
    })
  })

  describe('Invalid applications - Missing required fields', () => {
    test('should reject app without name', () => {
      // GIVEN: An app configuration missing the required name field
      const invalidApp = {
        version: '1.0.0',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeUnknownSync(AppSchema)(invalidApp as any)
      }).toThrow()
    })

    test('should reject empty object', () => {
      // GIVEN: An empty object
      const invalidApp = {}

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeUnknownSync(AppSchema)(invalidApp as any)
      }).toThrow()
    })
  })

  describe('Invalid data - Wrong types', () => {
    test('should reject null', () => {
      // GIVEN: A null value
      const invalidInput = null

      // WHEN: The value is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeUnknownSync(AppSchema)(invalidInput as any)
      }).toThrow()
    })

    test('should reject undefined', () => {
      // GIVEN: An undefined value
      const invalidInput = undefined

      // WHEN: The value is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeUnknownSync(AppSchema)(invalidInput as any)
      }).toThrow()
    })

    test('should reject string value', () => {
      // GIVEN: A string instead of an object
      const invalidInput = 'todo-app'

      // WHEN: The value is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeUnknownSync(AppSchema)(invalidInput as any)
      }).toThrow()
    })

    test('should reject array value', () => {
      // GIVEN: An array instead of an object
      const invalidInput = [{ name: 'todo-app' }]

      // WHEN: The value is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeUnknownSync(AppSchema)(invalidInput as any)
      }).toThrow()
    })

    test('should reject app with wrong name type', () => {
      // GIVEN: An app with number as name
      const invalidApp = {
        name: 123,
        version: '1.0.0',
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeUnknownSync(AppSchema)(invalidApp as any)
      }).toThrow()
    })

    test('should reject app with wrong version type', () => {
      // GIVEN: An app with number as version
      const invalidApp = {
        name: 'my-app',
        version: 1.0,
      }

      // WHEN: The app is validated against the schema
      // THEN: Validation should throw an error
      expect(() => {
        Schema.decodeUnknownSync(AppSchema)(invalidApp as any)
      }).toThrow()
    })
  })

  describe('Type inference', () => {
    test('should have correct TypeScript type for name only', () => {
      // GIVEN: A valid app configuration with only name
      const app = {
        name: 'my-app',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: TypeScript should infer the correct type
      const typedApp: App = result
      expect(typedApp.name).toBe('my-app')
      expect(typedApp.version).toBeUndefined()
      expect(typedApp.description).toBeUndefined()
    })

    test('should have correct TypeScript type for name and version', () => {
      // GIVEN: A valid app configuration with name and version
      const app = {
        name: 'my-app',
        version: '1.0.0',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: TypeScript should infer the correct type
      const typedApp: App = result
      expect(typedApp.name).toBe('my-app')
      expect(typedApp.version).toBe('1.0.0')
      expect(typedApp.description).toBeUndefined()
    })

    test('should have correct TypeScript type for name and description', () => {
      // GIVEN: A valid app configuration with name and description
      const app = {
        name: 'my-app',
        description: 'Test description',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: TypeScript should infer the correct type
      const typedApp: App = result
      expect(typedApp.name).toBe('my-app')
      expect(typedApp.version).toBeUndefined()
      expect(typedApp.description).toBe('Test description')
    })

    test('should have correct TypeScript type for all properties', () => {
      // GIVEN: A valid app configuration with all properties
      const app = {
        name: 'my-app',
        version: '1.0.0',
        description: 'Test description',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: TypeScript should infer the correct type
      const typedApp: App = result
      expect(typedApp.name).toBe('my-app')
      expect(typedApp.version).toBe('1.0.0')
      expect(typedApp.description).toBe('Test description')
    })
  })

  describe('Encoding', () => {
    test('should encode valid app with name only', () => {
      // GIVEN: A valid app configuration with only name
      const app = {
        name: 'my-app',
      }

      // WHEN: The app is encoded using the schema
      const encoded = Schema.encodeSync(AppSchema)(app)

      // THEN: The encoded value should match the original app
      expect(encoded).toEqual({
        name: 'my-app',
      })
    })

    test('should encode valid app with name and version', () => {
      // GIVEN: A valid app configuration with name and version
      const app = {
        name: 'my-app',
        version: '1.0.0',
      }

      // WHEN: The app is encoded using the schema
      const encoded = Schema.encodeSync(AppSchema)(app)

      // THEN: The encoded value should match the original app
      expect(encoded).toEqual({
        name: 'my-app',
        version: '1.0.0',
      })
    })

    test('should encode valid app with name and description', () => {
      // GIVEN: A valid app configuration with name and description
      const app = {
        name: 'my-app',
        description: 'Test description',
      }

      // WHEN: The app is encoded using the schema
      const encoded = Schema.encodeSync(AppSchema)(app)

      // THEN: The encoded value should match the original app
      expect(encoded).toEqual({
        name: 'my-app',
        description: 'Test description',
      })
    })

    test('should encode valid app with all properties', () => {
      // GIVEN: A valid app configuration with all properties
      const app = {
        name: 'my-app',
        version: '1.0.0',
        description: 'Test description',
      }

      // WHEN: The app is encoded using the schema
      const encoded = Schema.encodeSync(AppSchema)(app)

      // THEN: The encoded value should match the original app
      expect(encoded).toEqual({
        name: 'my-app',
        version: '1.0.0',
        description: 'Test description',
      })
    })
  })

  describe('Real-world examples', () => {
    test('should validate todo application with description', () => {
      // GIVEN: A real-world todo application configuration
      const app = {
        name: 'todo-master',
        version: '2.1.0',
        description: 'A simple and efficient todo list application for managing daily tasks',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: 'todo-master',
        version: '2.1.0',
        description: 'A simple and efficient todo list application for managing daily tasks',
      })
    })

    test('should validate todo application without description', () => {
      // GIVEN: A real-world todo application configuration without description
      const app = {
        name: 'todo-master',
        version: '2.1.0',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: 'todo-master',
        version: '2.1.0',
      })
    })

    test('should validate e-commerce application with description', () => {
      // GIVEN: A real-world e-commerce application configuration
      const app = {
        name: 'shoppro',
        version: '3.0.0-rc.1',
        description: 'Full-featured e-commerce platform with cart, checkout & payment processing',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: 'shoppro',
        version: '3.0.0-rc.1',
        description: 'Full-featured e-commerce platform with cart, checkout & payment processing',
      })
    })

    test('should validate blog application with description only', () => {
      // GIVEN: A blog application without version but with description
      const app = {
        name: 'blogcraft',
        description: 'Modern blogging platform with markdown support and SEO optimization',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: 'blogcraft',
        description: 'Modern blogging platform with markdown support and SEO optimization',
      })
    })

    test('should validate dashboard application with all properties', () => {
      // GIVEN: A dashboard application with all properties
      const app = {
        name: 'dashboard-admin',
        version: '1.5.2+build.20241016',
        description: 'Admin dashboard for analytics, user management & reporting',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: 'dashboard-admin',
        version: '1.5.2+build.20241016',
        description: 'Admin dashboard for analytics, user management & reporting',
      })
    })

    test('should validate scoped organization package with unicode description', () => {
      // GIVEN: A scoped organization package with unicode description
      const app = {
        name: '@acme/product',
        version: '0.1.0-dev',
        description: 'Product management system - Système de gestion de produits - 产品管理系统',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: '@acme/product',
        version: '0.1.0-dev',
        description: 'Product management system - Système de gestion de produits - 产品管理系统',
      })
    })
  })

  describe('Edge cases', () => {
    test('should accept app with minimum valid name and version', () => {
      // GIVEN: An app with single character name and minimum version
      const app = {
        name: 'x',
        version: '0.0.0',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: 'x',
        version: '0.0.0',
      })
    })

    test('should accept app with maximum length name', () => {
      // GIVEN: An app with name at maximum length
      const app = {
        name: 'a'.repeat(214),
        version: '1.0.0',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: 'a'.repeat(214),
        version: '1.0.0',
      })
    })

    test('should accept app with complex version identifiers', () => {
      // GIVEN: An app with complex pre-release and build metadata
      const app = {
        name: 'my-app',
        version: '1.0.0-rc.1.alpha+build.123.sha.abc',
      }

      // WHEN: The app is validated against the schema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The app should be accepted
      expect(result).toEqual({
        name: 'my-app',
        version: '1.0.0-rc.1.alpha+build.123.sha.abc',
      })
    })
  })

  describe('Error messages', () => {
    test('should provide helpful error for missing name', () => {
      // GIVEN: An app without required name field
      const invalidApp = {
        version: '1.0.0',
      }

      // WHEN: The app is validated against the schema
      try {
        Schema.decodeUnknownSync(AppSchema)(invalidApp as any)
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        // THEN: Error should be ParseError
        expect(error).toBeInstanceOf(Schema.SchemaError)
      }
    })

    test('should provide helpful error for invalid name', () => {
      // GIVEN: An app with invalid name format
      const invalidApp = {
        name: 'MyApp',
        version: '1.0.0',
      }

      // WHEN: The app is validated against the schema
      try {
        Schema.decodeSync(AppSchema)(invalidApp)
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        // THEN: Error should mention npm package naming
        expect(error).toBeInstanceOf(Schema.SchemaError)
        const message = String(error)
        expect(message).toContain('lowercase')
      }
    })

    test('should provide helpful error for invalid version', () => {
      // GIVEN: An app with invalid version format (meets length but wrong pattern)
      const invalidApp = {
        name: 'my-app',
        version: 'x.y.z',
      }

      // WHEN: The app is validated against the schema
      try {
        Schema.decodeSync(AppSchema)(invalidApp)
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        // THEN: Error should mention Semantic Versioning
        expect(error).toBeInstanceOf(Schema.SchemaError)
        const message = String(error)
        expect(message).toContain('Semantic Versioning')
      }
    })
  })

  describe('Bucket cross-validation', () => {
    test('should accept attachment field referencing a valid bucket', () => {
      const app = {
        name: 'test-app',
        buckets: [{ name: 'avatars' }],
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 1, name: 'photo', type: 'single-attachment', bucket: 'avatars' }],
          },
        ],
      }
      const result = Schema.decodeSync(AppSchema)(app)
      expect(result.name).toBe('test-app')
    })

    test('should reject attachment field referencing undefined bucket', () => {
      const app = {
        name: 'test-app',
        buckets: [{ name: 'avatars' }],
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 1, name: 'doc', type: 'single-attachment', bucket: 'documents' }],
          },
        ],
      }
      expect(() => Schema.decodeSync(AppSchema)(app)).toThrow(/undefined bucket/)
    })

    test('should accept attachment field without bucket (uses default)', () => {
      const app = {
        name: 'test-app',
        buckets: [{ name: 'avatars' }],
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 1, name: 'photo', type: 'single-attachment' }],
          },
        ],
      }
      const result = Schema.decodeSync(AppSchema)(app)
      expect(result.name).toBe('test-app')
    })

    test('should refuse an undeclared bucket when buckets is omitted', () => {
      const app = {
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 1, name: 'photo', type: 'single-attachment', bucket: 'anything' }],
          },
        ],
      }
      expect(() => Schema.decodeSync(AppSchema)(app)).toThrow(
        /Table 'users' field 'photo' references undefined bucket 'anything'/
      )
    })

    test('should accept the engine-served avatars and system buckets, declared or not', () => {
      const fields = [
        { id: 1, name: 'portrait', type: 'single-attachment', bucket: 'avatars' },
        { id: 2, name: 'scans', type: 'multiple-attachments', bucket: 'system' },
      ]
      const tables = [{ id: 1, name: 'users', fields }]
      expect(Schema.decodeSync(AppSchema)({ name: 'test-app', tables }).name).toBe('test-app')
      const declared = { name: 'test-app', buckets: [{ name: 'covers' }], tables }
      expect(Schema.decodeSync(AppSchema)(declared).name).toBe('test-app')
    })

    test('should validate multiple-attachments bucket references', () => {
      const app = {
        name: 'test-app',
        buckets: [{ name: 'docs' }],
        tables: [
          {
            id: 1,
            name: 'posts',
            fields: [{ id: 1, name: 'files', type: 'multiple-attachments', bucket: 'invalid' }],
          },
        ],
      }
      expect(() => Schema.decodeSync(AppSchema)(app)).toThrow(/undefined bucket/)
    })
  })

  describe('Bucket role cross-validation', () => {
    test('should accept bucket permissions with any role name when auth.roles is not defined', () => {
      // When auth.roles is not explicitly defined, any role name is accepted.
      // Role cross-validation only activates when auth.roles is explicitly configured.
      const app = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'docs',
            permissions: { upload: ['admin', 'editor'] },
          },
        ],
      }
      const result = Schema.decodeUnknownSync(AppSchema)(app)
      expect(result.buckets).toHaveLength(1)
    })

    test('should reject bucket permissions referencing undefined role when auth.roles is defined', () => {
      // When auth.roles is explicitly defined, permissions must reference known roles.
      const app = {
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor' }],
        },
        buckets: [
          {
            name: 'docs',
            permissions: { upload: ['admin', 'nonexistent'] },
          },
        ],
      }
      expect(() => Schema.decodeUnknownSync(AppSchema)(app)).toThrow(/undefined role/)
    })

    test('should accept bucket permissions with valid roles when auth.roles is defined', () => {
      const app = {
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor' }],
        },
        buckets: [
          {
            name: 'docs',
            permissions: { upload: ['admin', 'editor'], download: 'authenticated' },
          },
        ],
      }
      const result = Schema.decodeUnknownSync(AppSchema)(app)
      expect(result.buckets).toHaveLength(1)
    })
  })

  describe('Strict mode - unknown property rejection', () => {
    const decodeStrict = Schema.decodeUnknownSync(AppSchema, { onExcessProperty: 'error' })

    test('should accept a valid config with only known properties', () => {
      // GIVEN: A config using only known top-level properties
      const app = {
        name: 'test-app',
        version: '1.0.0',
        description: 'A valid application',
      }

      // WHEN: The config is validated in strict mode
      const result = decodeStrict(app)

      // THEN: It is accepted without error
      expect(result.name).toBe('test-app')
      expect(result.version).toBe('1.0.0')
      expect(result.description).toBe('A valid application')
    })

    test('should reject unknown top-level properties', () => {
      // GIVEN: A config with an unknown top-level property "unknownProp"
      const app = { name: 'test-app', unknownProp: true }

      // WHEN/THEN: The config is validated and fails mentioning the unknown property
      expect(() => decodeStrict(app)).toThrow(/unknownProp/)
    })

    test('should reject typo-like top-level properties (tabel instead of tables)', () => {
      // GIVEN: A config with "tabel" (typo for "tables")
      const app = {
        name: 'test-app',
        tabel: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      }

      // WHEN/THEN: Validation fails with an error mentioning "tabel"
      expect(() => decodeStrict(app)).toThrow(/tabel/)
    })

    test('should reject typo-like top-level properties (thme instead of theme)', () => {
      // GIVEN: A config with "thme" (typo for "theme")
      const app = {
        name: 'test-app',
        thme: { colors: { primary: '#3b82f6' } },
      }

      // WHEN/THEN: Validation fails with an error mentioning "thme"
      expect(() => decodeStrict(app)).toThrow(/thme/)
    })

    test('should reject multiple unknown properties and mention at least one', () => {
      // GIVEN: A config with multiple unknown properties
      const app = { name: 'test-app', foo: 'bar', baz: 42 }

      // WHEN/THEN: Validation fails
      expect(() => decodeStrict(app)).toThrow()
    })

    test('should reject unknown nested properties in table configuration', () => {
      // GIVEN: A table with an unknown property "unknownTableProp"
      const app = {
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            unknownTableProp: true,
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      }

      // WHEN/THEN: Validation fails with an error mentioning the unknown table property
      expect(() => decodeStrict(app)).toThrow(/unknownTableProp/)
    })

    test('should reject unknown nested properties in auth configuration', () => {
      // GIVEN: An auth config with an unknown property
      const app = {
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          unknownAuthProp: true,
        },
      }

      // WHEN/THEN: Validation fails with an error mentioning the unknown auth property
      expect(() => decodeStrict(app)).toThrow(/unknownAuthProp/)
    })

    test('should provide helpful error messages that include the unknown property name', () => {
      // GIVEN: A config with a clearly named unknown property
      const app = { name: 'test-app', databse: {} }

      // WHEN: The config is validated
      // THEN: The error message includes the property name so the user can identify the typo
      try {
        decodeStrict(app)
        expect.unreachable('Should have thrown')
      } catch (error) {
        const message = error instanceof Schema.SchemaError ? error.message : String(error)
        expect(message).toContain('databse')
      }
    })
  })

  describe('System source catalog (app.systemSources) wiring', () => {
    test('should accept an app declaring a named systemSources catalog', () => {
      // GIVEN: an app with a named system-source catalog (no references yet)
      const app = {
        name: 'console-app',
        systemSources: [
          { name: 'runs', endpoint: '/api/admin/automations/runs', rowsKey: 'items' },
          { name: 'global-search', endpoint: '/api/admin/search', rowsKey: 'groups' },
        ],
      }

      // WHEN: validated against the root AppSchema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: the catalog is wired onto the app and round-trips
      expect(result.systemSources).toHaveLength(2)
      expect(result.systemSources?.map((s) => s.name)).toEqual(['runs', 'global-search'])
    })

    test('should accept a data-table that binds via the { systemSource } shorthand to a declared source', () => {
      // GIVEN: a data-table referencing the declared 'runs' source by name
      const app = {
        name: 'console-app',
        systemSources: [{ name: 'runs', endpoint: '/api/admin/automations/runs' }],
        pages: [
          {
            name: 'runs',
            path: '/runs',
            components: [
              {
                type: 'table',
                dataSource: { systemSource: 'runs' },
                columns: [{ field: 'automationName', label: 'Automatisation' }],
              },
            ],
          },
        ],
      }

      // WHEN/THEN: the reference resolves to the catalog → app validates
      const result = Schema.decodeSync(AppSchema)(app)
      expect(result.systemSources?.[0]?.name).toBe('runs')
    })

    test('should reject a { systemSource } reference to a source not in the catalog (offline-validate win)', () => {
      // GIVEN: a data-table referencing 'ghost', which is NOT declared
      const app = {
        name: 'console-app',
        systemSources: [{ name: 'runs', endpoint: '/api/admin/automations/runs' }],
        pages: [
          {
            name: 'runs',
            path: '/runs',
            components: [{ type: 'table', dataSource: { systemSource: 'ghost' } }],
          },
        ],
      }

      // WHEN/THEN: AppSchema cross-validation rejects the unknown reference
      expect(() => Schema.decodeSync(AppSchema)(app)).toThrow(
        /system source 'ghost' which is not declared/
      )
    })

    test('should reject a catalog with duplicate source names', () => {
      // GIVEN: two catalog entries sharing the name 'runs'
      const app = {
        name: 'console-app',
        systemSources: [
          { name: 'runs', endpoint: '/api/admin/automations/runs' },
          { name: 'runs', endpoint: '/api/admin/automations/runs', query: { status: 'failed' } },
        ],
      }

      // WHEN/THEN: the catalog uniqueness filter rejects the duplicate
      expect(() => Schema.decodeSync(AppSchema)(app)).toThrow(/System source names must be unique/)
    })

    test('should keep the inline { system: { endpoint } } binding working alongside the catalog', () => {
      // GIVEN: an app with a catalog AND a data-table using the UNCHANGED inline
      // system binding (the catalog and inline forms coexist)
      const app = {
        name: 'console-app',
        systemSources: [{ name: 'runs', endpoint: '/api/admin/automations/runs' }],
        pages: [
          {
            name: 'inline',
            path: '/inline',
            components: [
              {
                type: 'table',
                dataSource: {
                  system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items' },
                },
                columns: [{ field: 'status', label: 'État' }],
              },
            ],
          },
        ],
      }

      // WHEN/THEN: the inline form still validates with the catalog present
      const result = Schema.decodeSync(AppSchema)(app)
      expect(result.systemSources?.[0]?.name).toBe('runs')
    })
  })

  describe('Data-table component field decoding via the page-component union', () => {
    // Regression guard: AppSchema decodes a page's `table` component through the
    // `tableFields` union member (NOT `DataTableSchema`). A field present on
    // `DataTableSchema` but missing from `tableFields` is silently STRIPPED here even
    // though a DataTableSchema-only test would still pass. These assertions lock the
    // field to the union member AppSchema actually uses.
    test('should carry a data-table noMatchMessage through the AppSchema decode (not strip it)', () => {
      // GIVEN: a page whose data-table carries both emptyMessage and the distinct
      // query-echoing noMatchMessage
      const app = {
        name: 'console-app',
        tables: [{ name: 'products', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          {
            name: 'products',
            path: '/products',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products' },
                columns: [{ field: 'name', label: 'Produit' }],
                emptyMessage: 'Aucun produit pour le moment',
                noMatchMessage: 'Aucun produit ne correspond à « {query} »',
              },
            ],
          },
        ],
      }

      // WHEN: validated against the root AppSchema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: the data-table component decodes with BOTH messages preserved — the
      // page-component union member carries noMatchMessage, it is not dropped.
      const component = result.pages?.[0]?.components?.[0]
      if (!component || !('type' in component) || component.type !== 'table') {
        throw new Error('expected a data-table component')
      }
      expect(component.emptyMessage).toBe('Aucun produit pour le moment')
      expect(component.noMatchMessage).toBe('Aucun produit ne correspond à « {query} »')
    })

    test('should leave noMatchMessage undefined when omitted (falls back to emptyMessage)', () => {
      // GIVEN: a data-table page that sets only emptyMessage
      const app = {
        name: 'console-app',
        tables: [{ name: 'products', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          {
            name: 'products',
            path: '/products',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products' },
                columns: [{ field: 'name', label: 'Produit' }],
                emptyMessage: 'Aucun produit pour le moment',
              },
            ],
          },
        ],
      }

      // WHEN/THEN: the optional noMatchMessage decodes as undefined (backward compatible)
      const result = Schema.decodeSync(AppSchema)(app)
      const component = result.pages?.[0]?.components?.[0]
      if (!component || !('type' in component) || component.type !== 'table') {
        throw new Error('expected a data-table component')
      }
      expect(component.noMatchMessage).toBeUndefined()
    })
  })

  describe('Chart component field decoding via the page-component union', () => {
    // Regression guard: AppSchema decodes a page's `chart` component through the
    // `chartFields` union member (the chart is single-source — there is no
    // `chart/schema.ts` composer, unlike data-table). A field added to `chartFields`
    // but lost from the page-component union would be silently STRIPPED here; this
    // locks the `emptyState` (named empty-region) field to the union member
    // AppSchema actually decodes through.
    test('should carry a chart emptyState (named empty-region) through the AppSchema decode (not strip it)', () => {
      // GIVEN: a page whose system-bound chart declares a named empty-state region
      // (role + accessible name + body title) alongside the plain emptyMessage
      const app = {
        name: 'audience-app',
        pages: [
          {
            name: 'audience',
            path: '/audience',
            components: [
              {
                type: 'chart',
                dataSource: {
                  system: { endpoint: '/api/analytics/overview', rowsKey: 'timeSeries' },
                },
                chartType: 'area',
                xAxis: { field: 'period', format: 'date' },
                series: [{ field: 'pageViews', label: 'Pages vues' }],
                emptyMessage: 'No audience data yet',
                emptyState: {
                  role: 'region',
                  name: 'Aucune donnée',
                  title: 'Aucune visite sur la période',
                },
              },
            ],
          },
        ],
      }

      // WHEN: validated against the root AppSchema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: the chart component decodes with the named empty-region preserved —
      // the page-component union member carries emptyState, it is not dropped.
      const component = result.pages?.[0]?.components?.[0]
      if (!component || !('type' in component) || component.type !== 'chart') {
        throw new Error('expected a chart component')
      }
      expect(component.emptyState).toEqual({
        role: 'region',
        name: 'Aucune donnée',
        title: 'Aucune visite sur la période',
      })
    })

    test('should leave emptyState undefined when omitted (backward compatible — plain unnamed empty)', () => {
      // GIVEN: a chart that sets only the plain emptyMessage (no emptyState)
      const app = {
        name: 'audience-app',
        pages: [
          {
            name: 'audience',
            path: '/audience',
            components: [
              {
                type: 'chart',
                dataSource: {
                  system: { endpoint: '/api/analytics/overview', rowsKey: 'timeSeries' },
                },
                chartType: 'area',
                xAxis: { field: 'period', format: 'date' },
                series: [{ field: 'pageViews', label: 'Pages vues' }],
                emptyMessage: 'No audience data yet',
              },
            ],
          },
        ],
      }

      // WHEN/THEN: the optional emptyState decodes as undefined (charts without it
      // keep the plain unnamed empty placeholder)
      const result = Schema.decodeSync(AppSchema)(app)
      const component = result.pages?.[0]?.components?.[0]
      if (!component || !('type' in component) || component.type !== 'chart') {
        throw new Error('expected a chart component')
      }
      expect(component.emptyState).toBeUndefined()
    })

    test('should reject an emptyState with an empty accessible name (minLength 1)', () => {
      // GIVEN: a chart whose emptyState.name is the empty string (a region with no
      // accessible name would be unannounceable)
      const app = {
        name: 'audience-app',
        pages: [
          {
            name: 'audience',
            path: '/audience',
            components: [
              {
                type: 'chart',
                dataSource: {
                  system: { endpoint: '/api/analytics/overview', rowsKey: 'timeSeries' },
                },
                chartType: 'area',
                xAxis: { field: 'period', format: 'date' },
                series: [{ field: 'pageViews', label: 'Pages vues' }],
                emptyState: { role: 'region', name: '' },
              },
            ],
          },
        ],
      }

      // WHEN/THEN: validation rejects the empty accessible name
      expect(() => Schema.decodeSync(AppSchema)(app)).toThrow()
    })
  })

  describe('Record-action filter field cross-validation', () => {
    // A record action's filter field becomes a SQL identifier. On SQLite an
    // unknown one degrades to a string literal and the predicate can match the
    // whole table, so a typo on a `delete` is a silent mass-deletion. These
    // tests pin the boot-time refusal and, just as importantly, the four cases
    // that must KEEP validating.
    const contactsTable = {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'email', type: 'single-line-text' },
        { id: 2, name: 'status', type: 'single-line-text' },
      ],
    }

    const appWithFilterField = (field: string) => ({
      name: 'test-app',
      tables: [contactsTable],
      automations: [
        {
          name: 'purge',
          trigger: { type: 'webhook', method: 'POST' },
          actions: [
            {
              name: 'deleteRecord',
              type: 'record',
              operator: 'delete',
              props: {
                table: 'contacts',
                filter: { conditions: [{ field, operator: 'notEquals', value: 'zzz' }] },
              },
            },
          ],
        },
      ],
    })

    test('rejects a record/delete filter naming a field the table does not declare', () => {
      expect(() => Schema.decodeUnknownSync(AppSchema)(appWithFilterField('emial'))).toThrow(
        /filters on field 'emial' which does not exist in table 'contacts'/
      )
    })

    test('accepts a record/delete filter naming a declared field', () => {
      const result = Schema.decodeUnknownSync(AppSchema)(appWithFilterField('email'))
      expect(result.name).toBe('test-app')
    })

    test("accepts the system column 'id', which never appears in fields[]", () => {
      // A record filter commonly targets `id`. Without the system exemption this
      // refinement would refuse to boot apps already in use.
      const result = Schema.decodeUnknownSync(AppSchema)(appWithFilterField('id'))
      expect(result.name).toBe('test-app')
    })

    test('accepts a templated field, which has no name to check until run time', () => {
      const result = Schema.decodeUnknownSync(AppSchema)(
        appWithFilterField('{{trigger.data.column}}')
      )
      expect(result.name).toBe('test-app')
    })

    test('rejects an unknown field nested inside a path branch', () => {
      // Proves the walk descends into container actions. A rule that checked
      // only top-level actions would let a typo inside a branch validate.
      const app = {
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'branching-purge',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'route',
                type: 'path',
                operator: 'branch',
                props: {
                  paths: [
                    {
                      name: 'vip',
                      condition: {
                        conditions: [{ field: 'status', operator: 'equals', value: 'vip' }],
                      },
                      actions: [
                        {
                          name: 'deleteNested',
                          type: 'record',
                          operator: 'delete',
                          props: {
                            table: 'contacts',
                            filter: {
                              conditions: [{ field: 'emial', operator: 'notEquals', value: 'zzz' }],
                            },
                          },
                        },
                      ],
                    },
                    {
                      name: 'rest',
                      actions: [
                        {
                          name: 'noop',
                          type: 'record',
                          operator: 'delete',
                          props: {
                            table: 'contacts',
                            filter: {
                              conditions: [{ field: 'email', operator: 'equals', value: 'x' }],
                            },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      }
      expect(() => Schema.decodeUnknownSync(AppSchema)(app)).toThrow(
        /filters on field 'emial' which does not exist in table 'contacts'/
      )
    })

    test('rejects a batchUpsert matchField the table does not declare', () => {
      const app = {
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'sync',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upsertMany',
                type: 'record',
                operator: 'batchUpsert',
                props: {
                  table: 'contacts',
                  items: '{{trigger.data.items}}',
                  matchField: 'externalId',
                },
              },
            ],
          },
        ],
      }
      expect(() => Schema.decodeUnknownSync(AppSchema)(app)).toThrow(
        /filters on field 'externalId' which does not exist in table 'contacts'/
      )
    })

    test('stays silent when the table itself is unknown — that is the table rule', () => {
      const app = {
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'purge',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'deleteRecord',
                type: 'record',
                operator: 'delete',
                props: {
                  table: 'ghosts',
                  filter: { conditions: [{ field: 'emial', operator: 'notEquals', value: 'z' }] },
                },
              },
            ],
          },
        ],
      }
      // The table rule fires first and owns the verdict; this rule must not
      // report the same config problem in a second voice.
      expect(() => Schema.decodeUnknownSync(AppSchema)(app)).toThrow(
        /references table 'ghosts' which does not exist/
      )
    })
  })

  describe('Record-trigger condition field cross-validation', () => {
    // A trigger condition field never becomes a SQL identifier — it is resolved
    // in memory against the event's record — so there is no mass-deletion path
    // here. The failure is silence instead, in BOTH directions: an unresolvable
    // name reads as "empty", so `isEmpty` makes the automation fire on every
    // event and `isNotEmpty` makes it never fire at all. The never-firing half
    // leaves no failed run and no log line, so boot is the last place it is
    // observable — which is what these tests exist to keep true.
    const projectsTable = {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'status', type: 'single-line-text' },
      ],
    }

    const appWithConditionField = (field: string) => ({
      name: 'test-app',
      tables: [projectsTable],
      automations: [
        {
          name: 'archive-projects',
          trigger: {
            type: 'record',
            table: 'projects',
            events: ['update'],
            condition: { conditions: [{ field, operator: 'isNotEmpty' }] },
          },
          actions: [
            {
              name: 'archiveIt',
              type: 'record',
              operator: 'delete',
              props: {
                table: 'projects',
                filter: {
                  conditions: [
                    { field: 'id', operator: 'equals', value: '{{trigger.data.record.id}}' },
                  ],
                },
              },
            },
          ],
        },
      ],
    })

    test('rejects a trigger condition naming a field the table does not declare', () => {
      expect(() => Schema.decodeUnknownSync(AppSchema)(appWithConditionField('staus'))).toThrow(
        /trigger condition field 'staus' does not exist in table 'projects'/
      )
    })

    test('accepts a trigger condition naming a declared field', () => {
      const result = Schema.decodeUnknownSync(AppSchema)(appWithConditionField('status'))
      expect(result.name).toBe('test-app')
    })

    test("accepts the system column 'id', which never appears in fields[]", () => {
      const result = Schema.decodeUnknownSync(AppSchema)(appWithConditionField('id'))
      expect(result.name).toBe('test-app')
    })

    test('accepts a {{...}} template, whose name is only knowable at run time', () => {
      const result = Schema.decodeUnknownSync(AppSchema)(appWithConditionField('{{record.status}}'))
      expect(result.name).toBe('test-app')
    })

    test('stays silent when the table itself is unknown — that is the table rule', () => {
      const app = {
        name: 'test-app',
        tables: [projectsTable],
        automations: [
          {
            name: 'archive-projects',
            trigger: {
              type: 'record',
              table: 'ghosts',
              events: ['update'],
              condition: { conditions: [{ field: 'staus', operator: 'isNotEmpty' }] },
            },
            actions: [
              {
                name: 'archiveIt',
                type: 'record',
                operator: 'delete',
                props: {
                  table: 'projects',
                  filter: {
                    conditions: [
                      { field: 'id', operator: 'equals', value: '{{trigger.data.record.id}}' },
                    ],
                  },
                },
              },
            ],
          },
        ],
      }
      expect(() => Schema.decodeUnknownSync(AppSchema)(app)).toThrow(
        /references table 'ghosts' which does not exist/
      )
    })
  })
  describe('Automation table cross-validation', () => {
    // A config with no `tables` key declares an EMPTY set of tables, so every
    // automation surface naming one is refused there too — that config is the
    // one where every name is wrong, and the easiest one to leave unchecked.
    const httpAction = {
      name: 'logIt',
      type: 'http',
      operator: 'post',
      props: { url: 'https://hooks.example.com/x' },
    }

    test('refuses a record trigger when the config declares no tables', () => {
      const app = {
        name: 'order-desk',
        automations: [
          {
            name: 'announce-order',
            trigger: { type: 'record', table: 'orders', events: ['create'] },
            actions: [httpAction],
          },
        ],
      }
      expect(() => Schema.decodeUnknownSync(AppSchema)(app)).toThrow(
        /Automation 'announce-order' record trigger references table 'orders' which does not exist/
      )
    })

    test('refuses a record action when the config declares no tables', () => {
      const app = {
        name: 'order-desk',
        automations: [
          {
            name: 'daily-summary',
            trigger: { type: 'cron', expression: '0 7 * * *' },
            actions: [
              {
                name: 'writeSummary',
                type: 'record',
                operator: 'create',
                props: { table: 'daily_summaries', data: { day: 'x' } },
              },
            ],
          },
        ],
      }
      expect(() => Schema.decodeUnknownSync(AppSchema)(app)).toThrow(
        /Automation 'daily-summary' record action 'writeSummary' references table 'daily_summaries' which does not exist/
      )
    })

    const supportDesk = (table: string) => ({
      name: 'support-desk',
      tables: [
        { id: 1, name: 'tickets', fields: [{ id: 1, name: 'subject', type: 'single-line-text' }] },
      ],
      automations: [
        { name: 'notify-on-comment', trigger: { type: 'comment', table }, actions: [httpAction] },
      ],
    })

    test('refuses a comment trigger naming an undeclared table', () => {
      expect(() => Schema.decodeUnknownSync(AppSchema)(supportDesk('ticket'))).toThrow(
        /Automation 'notify-on-comment' comment trigger references table 'ticket' which does not exist/
      )
    })

    test('accepts a comment trigger naming a declared table', () => {
      expect(() => Schema.decodeUnknownSync(AppSchema)(supportDesk('tickets'))).not.toThrow()
    })

    test('accepts automations naming no table when the config declares no tables', () => {
      const app = {
        name: 'hooks-only',
        automations: [
          { name: 'ping', trigger: { type: 'webhook', method: 'POST' }, actions: [httpAction] },
        ],
      }
      expect(() => Schema.decodeUnknownSync(AppSchema)(app)).not.toThrow()
    })
  })

  describe('Type-level integrity (deep-instantiation guard)', () => {
    // Every additional top-level `Schema.check` — and, less obviously, every
    // additional top-level FIELD whose schema nests unions and arrays — consumes
    // TypeScript's instantiation-depth budget. When it runs out, the derived
    // `App` type silently collapses to `never`.
    //
    // The failure mode is what makes this guard worth its weight: a collapse does
    // not report itself here. It surfaces as a wall of unrelated type errors in
    // whichever ~36 modules happen to consume `App`, none of which names the real
    // cause. These assertions turn that into one legible failure at the source.
    test('should keep the derived App type inhabited, not collapsed to never', () => {
      // GIVEN: a value typed through the derived `App` type. If `App` were
      // `never`, `name` would not be assignable and this file would not compile.
      const app: Pick<App, 'name'> = { name: 'depth-probe' }

      // WHEN / THEN: the property survives to runtime, so the type is inhabited
      expect(app.name).toBe('depth-probe')
    })

    test('should keep every top-level key reachable on the derived App type', () => {
      // GIVEN: one field per family that carries the most nesting — a collapse
      // tends to take the newest key first, so `links` is asserted explicitly.
      //
      // `design` is here for the second reason the comment above names: it is
      // an object of nine optional keys, one of which (`zones`) is an ARRAY of
      // STRUCTS carrying an optional nested struct. That is the exact shape
      // that spends instantiation depth without adding a `Schema.check`. A
      // TypeScript config writes its design system under `satisfies`: if
      // `Design` degraded to `never` or `unknown`, that would stop constraining
      // anything AND STILL COMPILE.
      const app: Partial<App> = {
        name: 'depth-probe',
        links: [{ slug: 'probe', to: 'https://example.com' }],
        redirects: [{ from: '/old', to: '/new' }],
        design: {
          colorScheme: 'dark',
          voice: { pronoun: 'tu' },
          zones: [
            { pattern: '/admin/*', zone: 'product' },
            {
              pattern: 'everything else',
              zone: 'marketing',
              voice: { pronoun: 'vous', avoid: ['No jargon above the fold.'] },
            },
          ],
        },
      }

      // WHEN / THEN: all three array keys type-check and round-trip. The
      // `colorScheme` assertion is the load-bearing one: it is a literal union,
      // so it survives only while the type is genuinely inhabited — a collapse
      // to `never` fails to compile here, and a widening to `unknown` would
      // make `'dark'` unassignable to the read below.
      expect(app.links?.[0]?.slug).toBe('probe')
      expect(app.redirects?.[0]?.from).toBe('/old')
      const scheme: 'light' | 'dark' | 'system' | undefined = app.design?.colorScheme
      expect(scheme).toBe('dark')
      expect(app.design?.zones?.[1]?.voice?.pronoun).toBe('vous')
    })
  })

  describe('Approval actions need auth wherever they sit', () => {
    const decode = Schema.decodeUnknownSync(AppSchema)

    test.each([
      ['at the top level', [askFinance]],
      ['inside a loop', inLoop([askFinance])],
      ['inside a branch', inBranch([askFinance])],
      ['inside a loop inside a branch', inBranch(inLoop([askFinance]))],
    ])('refuses an approval %s without auth, and accepts it with auth', (_where, actions) => {
      expect(() => decode(claimsApp(actions, false))).toThrow(
        'Approval actions require auth configuration to be enabled'
      )
      expect(() => decode(claimsApp(actions, true))).not.toThrow()
    })

    test('refuses an approval declared as an action template, however deep, without auth', () => {
      expect(() => decode(templatedClaimsApp(false))).toThrow(
        'Approval actions require auth configuration to be enabled'
      )
      expect(() => decode(templatedClaimsApp(true))).not.toThrow()
    })
  })

  describe('Automation cross-validation reads every trigger, not only the first', () => {
    const decode = Schema.decodeUnknownSync(AppSchema)
    const note = {
      name: 'note',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return {} }' },
    }
    const orders = {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
    }
    const digest = (second: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      name: 'shop',
      tables: [orders],
      ...extra,
      automations: [
        {
          name: 'order-digest',
          triggers: [{ name: 'nightly', type: 'cron', expression: '0 2 * * *' }, second],
          actions: [note],
        },
      ],
    })

    test('refuses a second record trigger naming a missing table', () => {
      expect(() =>
        decode(digest({ name: 'new-refund', type: 'record', table: 'refunds', events: ['create'] }))
      ).toThrow("Automation 'order-digest' record trigger references table 'refunds'")
    })

    test('refuses a second record trigger watching a missing field', () => {
      expect(() =>
        decode(
          digest({
            name: 'order-change',
            type: 'record',
            table: 'orders',
            events: ['update'],
            watchFields: ['status'],
          })
        )
      ).toThrow("watchField 'status' does not exist in table 'orders'")
    })

    test('refuses a second record trigger whose condition names a missing field', () => {
      expect(() =>
        decode(
          digest({
            name: 'order-change',
            type: 'record',
            table: 'orders',
            events: ['update'],
            condition: { conditions: [{ field: 'status', operator: 'isNotEmpty' }] },
          })
        )
      ).toThrow("trigger condition field 'status' does not exist in table 'orders'")
    })

    test('refuses a second form trigger naming a missing form', () => {
      expect(() =>
        decode(digest({ name: 'order-form', type: 'form', form: 'place-order' }))
      ).toThrow("form trigger references form 'place-order'")
    })

    test('requires auth for a second auth trigger', () => {
      expect(() => decode(digest({ name: 'welcome', type: 'auth', events: ['signUp'] }))).toThrow(
        'Auth triggers require auth configuration to be enabled'
      )
    })

    test('refuses a second session webhook without auth', () => {
      expect(() =>
        decode(
          digest({ name: 'deploy', type: 'webhook', method: 'POST', auth: { type: 'session' } })
        )
      ).toThrow("Automation 'order-digest': a webhook with auth type 'session'")
    })

    test('accepts the same triggers once their references exist', () => {
      expect(() =>
        decode(digest({ name: 'new-order', type: 'record', table: 'orders', events: ['create'] }))
      ).not.toThrow()
    })
  })
})
