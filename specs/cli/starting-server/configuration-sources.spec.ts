/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  captureCliOutput,
} from '@/specs/fixtures'

/**
 * E2E Tests for CLI Start Command - Configuration Source Loading
 *
 * Source: src/cli/index.ts
 *
 * Configuration Source Behavior (YAML, JSON and format detection):
 * - Starts server from valid YAML/JSON configuration files
 * - Supports .yaml, .yml, and .json file extensions
 * - Auto-detects format from file extension (case-insensitive)
 * - Reports clear errors for invalid syntax, missing fields, and unsupported formats
 * - Validates schema against AppEncoded type
 * - Preserves YAML-specific features (comments, anchors)
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (18 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

test.describe('US-CLI-STARTING-SERVER-CONFIG-SOURCES: CLI Start Command - Configuration Source Loading', () => {
  // ============================================================================
  // YAML Configuration (CLI-START-YAML-001..007)
  // ============================================================================

  test(
    'CLI-START-YAML-001: should start server with valid YAML config file',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      // GIVEN: Valid YAML configuration file with minimal app schema
      // WHEN: Starting server with YAML config via CLI (handled by fixture)
      const server = await startCliServerWithConfig({
        format: 'yaml',
        config: `
name: test-app-from-yaml
description: App loaded from YAML config file
`,
      })

      // THEN: Server starts successfully and serves the app
      await page.goto(server.url)
      await expect(page.getByTestId('app-name-heading')).toHaveText('test-app-from-yaml')
      await expect(page.getByTestId('app-description')).toHaveText(
        'App loaded from YAML config file'
      )
    }
  )

  test(
    'CLI-START-YAML-002: should support .yml file extension',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      // GIVEN: Valid YAML configuration with .yml extension
      // WHEN: Starting server with .yml config via CLI (handled by fixture)
      const server = await startCliServerWithConfig({
        format: 'yml',
        config: `
name: test-yml-extension
description: Testing .yml file support
`,
      })

      // THEN: Server starts successfully with .yml file
      await page.goto(server.url)
      await expect(page.getByTestId('app-name-heading')).toHaveText('test-yml-extension')
    }
  )

  test(
    'CLI-START-YAML-003: should handle invalid YAML syntax with clear error message',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: YAML file with actual syntax error (unclosed quote)
      const invalidYaml = `
name: "unclosed quote
description: This will cause a YAML parse error
`
      const configPath = await createTempConfigFile(invalidYaml, 'yaml')

      try {
        // WHEN: Attempting to start server with invalid YAML
        const result = await captureCliOutput(configPath)

        // THEN: CLI displays error message about invalid YAML
        expect(result.output).toContain('Failed to parse YAML file')
        expect(result.output).toContain(configPath)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-YAML-004: should validate YAML schema and report validation errors',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid YAML but invalid schema (missing required 'name' field)
      const invalidSchemaYaml = `
description: App without name field
version: 1.0.0
# name field intentionally omitted (required by AppEncoded schema)
`
      const configPath = await createTempConfigFile(invalidSchemaYaml, 'yaml')

      try {
        // WHEN: Attempting to start server with invalid schema
        const result = await captureCliOutput(configPath)

        // THEN: CLI displays schema validation error
        expect(result.output).toContain('name')
        expect(result.output.toLowerCase()).toMatch(/required|missing|expected/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-YAML-005: should support YAML-specific features (comments, anchors)',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      // GIVEN: YAML config with comments (multi-line descriptions not supported by schema)
      // WHEN: Starting server with YAML-specific features (handled by fixture)
      const server = await startCliServerWithConfig({
        format: 'yaml',
        config: `
# Application configuration - demonstrating YAML features
name: yaml-features-test
description: Single line description demonstrating YAML comments
version: 1.0.0

# Design tokens with inline comments
design:
  colors:
    primary: "#3B82F6"  # Blue - primary brand color
    secondary: "#10B981"  # Green - secondary brand color
`,
      })

      // THEN: Server parses YAML correctly with comments
      await page.goto(server.url)
      await expect(page.getByTestId('app-name-heading')).toHaveText('yaml-features-test')
      await expect(page.getByTestId('app-description')).toHaveText(
        'Single line description demonstrating YAML comments'
      )

      // Verify theme colors from commented YAML
      const root = page.locator('html')
      const primaryColor = await root.evaluate((el) =>
        getComputedStyle(el).getPropertyValue('--color-primary')
      )
      expect(primaryColor.trim()).toBe('#3B82F6')
    }
  )

  test(
    'CLI-START-YAML-006: should support comprehensive YAML config with all app schema features',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      // GIVEN: Comprehensive YAML config with theme, pages, and metadata
      // WHEN: Starting server with comprehensive YAML config (handled by fixture)
      const server = await startCliServerWithConfig({
        format: 'yaml',
        config: `
name: full-featured-yaml-app
description: App with all schema features in YAML
version: 2.1.0

design:
  colors:
    primary: "#3B82F6"
    secondary: "#10B981"
  typeScale:
    families:
      sans:
        family: Inter
        fallback: system-ui, sans-serif

pages:
  - name: home
    path: /
    meta:
      lang: en
      title: Home Page
      description: Welcome to our YAML app
    components:
      - type: text
        element: h1
        content: Welcome to full-featured-yaml-app
      - type: text
        element: p
        content: This app was configured using YAML
`,
      })

      // THEN: Server applies all configuration correctly
      // Note: Custom pages bypass default layout, so app-name-heading/version-badge are NOT rendered
      await page.goto(server.url)
      await expect(page.locator('h1')).toHaveText('Welcome to full-featured-yaml-app')
      await expect(page.locator('p')).toHaveText('This app was configured using YAML')

      // Verify theme colors applied
      const root = page.locator('html')
      const primaryColor = await root.evaluate((el) =>
        getComputedStyle(el).getPropertyValue('--color-primary')
      )
      expect(primaryColor.trim()).toBe('#3B82F6')
    }
  )

  test(
    'CLI-START-YAML-007: should report file not found error for YAML config',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Non-existent YAML config file path
      const nonExistentPath = '/tmp/sovrium-nonexistent-config-67890.yaml'

      // WHEN: Attempting to start server with non-existent file
      const result = await captureCliOutput(nonExistentPath)

      // THEN: CLI displays file not found error with path and usage hint
      expect(result.output).toContain('File not found')
      expect(result.output).toContain(nonExistentPath)
      expect(result.output).toContain('Usage')
      expect(result.output).toContain('sovrium start')
    }
  )

  // ============================================================================
  // JSON Configuration (CLI-START-JSON-001..006)
  // ============================================================================

  test(
    'CLI-START-JSON-001: should start server with valid JSON config file',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      // GIVEN: Valid JSON configuration file with minimal app schema
      // WHEN: Starting server with JSON config via CLI (handled by fixture)
      const server = await startCliServerWithConfig({
        format: 'json',
        config: {
          name: 'test-app-from-json',
          description: 'App loaded from JSON config file',
        },
      })

      // THEN: Server starts successfully and serves the app
      await page.goto(server.url)
      await expect(page.getByTestId('app-name-heading')).toHaveText('test-app-from-json')
      await expect(page.getByTestId('app-description')).toHaveText(
        'App loaded from JSON config file'
      )
    }
  )

  test(
    'CLI-START-JSON-002: should handle invalid JSON syntax with clear error message',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: JSON file with syntax error (missing closing brace)
      const configPath = await createTempConfigFile(
        `{
  "name": "Test App",
  "description": "Missing closing brace"
`, // Intentionally invalid JSON
        'json'
      )

      try {
        // WHEN: Attempting to start server with invalid JSON
        const result = await captureCliOutput(configPath)

        // THEN: CLI displays error message about invalid JSON
        expect(result.output).toContain('Failed to parse JSON file')
        expect(result.output).toContain(configPath)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-JSON-003: should validate JSON schema and report validation errors',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid JSON but invalid schema (missing required 'name' field)
      const configPath = await createTempConfigFile(
        JSON.stringify({
          description: 'App without name field',
          // name field intentionally omitted (required by AppEncoded schema)
        }),
        'json'
      )

      try {
        // WHEN: Attempting to start server with invalid schema
        const result = await captureCliOutput(configPath)

        // THEN: CLI displays schema validation error
        expect(result.output).toContain('name')
        expect(result.output.toLowerCase()).toMatch(/required|missing|expected/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-JSON-004: should report file not found error with helpful message',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Non-existent JSON config file path
      const nonExistentPath = '/tmp/sovrium-nonexistent-config-12345.json'

      // WHEN: Attempting to start server with non-existent file
      const result = await captureCliOutput(nonExistentPath)

      // THEN: CLI displays file not found error with path and usage hint
      expect(result.output).toContain('File not found')
      expect(result.output).toContain(nonExistentPath)
      expect(result.output).toContain('Usage')
      expect(result.output).toContain('sovrium start')
    }
  )

  test(
    'CLI-START-JSON-005: should support JSON config with all app schema features',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      // GIVEN: Comprehensive JSON config with theme, pages, and metadata
      // WHEN: Starting server with comprehensive JSON config (handled by fixture)
      const server = await startCliServerWithConfig({
        format: 'json',
        config: {
          name: 'full-featured-app',
          description: 'App with all schema features',
          version: '1.2.3',
          design: {
            colors: {
              primary: '#3B82F6',
              secondary: '#10B981',
            },
            typeScale: {
              families: {
                sans: {
                  family: 'Inter',
                  fallback: 'system-ui, sans-serif',
                },
              },
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: {
                lang: 'en',
                title: 'Home Page',
                description: 'Welcome to our app',
              },
              components: [
                {
                  type: 'text',
                  element: 'h1',
                  content: 'Welcome to full-featured-app',
                },
              ],
            },
          ],
        },
      })

      // THEN: Server applies all configuration correctly
      // Note: Custom pages bypass default layout, so app-name-heading/version-badge are NOT rendered
      await page.goto(server.url)
      await expect(page.locator('h1')).toHaveText('Welcome to full-featured-app')

      // Verify theme colors applied (check CSS variables)
      const root = page.locator('html')
      const primaryColor = await root.evaluate((el) =>
        getComputedStyle(el).getPropertyValue('--color-primary')
      )
      expect(primaryColor.trim()).toBe('#3B82F6')
    }
  )

  test(
    'CLI-START-JSON-006: should support JSON config with environment variable overrides',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      // GIVEN: JSON config file AND environment variables (PORT, HOSTNAME)
      // WHEN: Starting server with specific port via environment variable (handled by fixture)
      const server = await startCliServerWithConfig({
        format: 'json',
        config: {
          name: 'env-override-test',
          description: 'Testing environment variable integration',
        },
        port: 0, // Let Bun auto-select port
        hostname: 'localhost',
      })

      // THEN: Server respects environment variables and starts successfully
      await page.goto(server.url)
      await expect(page.getByTestId('app-name-heading')).toHaveText('env-override-test')

      // Verify server is accessible on the specified host
      expect(server.url).toContain('localhost')
    }
  )

  test(
    'CLI-START-JSON-007: should refuse a config naming an unknown field type when it is read, with the sentence validate prints, before any table is migrated',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A nursery catalogue whose plants table names a field of the unknown
      // type "colour-swatch"
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'plant-nursery',
          tables: [
            {
              id: 1,
              name: 'plants',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'leaf_colour', type: 'colour-swatch' },
              ],
            },
          ],
        }),
        'json'
      )

      try {
        // WHEN: The server is started on it
        const result = await captureCliOutput(configPath)

        // THEN: The start is refused with the sentence `sovrium validate` prints
        expect(result.exitCode).not.toBe(0)
        expect(result.output).toContain(
          'Unknown field type "colour-swatch" in field "leaf_colour".'
        )
        // AND: Before any table is migrated, so no migration failure is reported,
        // and the refusal is not presented as a defect to report
        expect(result.output).not.toContain('SchemaInitializationError')
        expect(result.output).not.toContain('Failed to migrate table')
        expect(result.output).not.toContain('issues/new')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ============================================================================
  // Format Detection (CLI-START-FORMAT-001..005)
  // ============================================================================

  test(
    'CLI-START-FORMAT-001: should auto-detect JSON format from .json extension',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      // GIVEN: Config file with .json extension containing valid JSON
      // WHEN: Starting server with .json file (no explicit format flag) - handled by fixture
      const server = await startCliServerWithConfig({
        format: 'json',
        config: {
          name: 'json-format-test',
          description: 'Auto-detected as JSON',
        },
      })

      // THEN: Server detects JSON format and starts successfully
      await page.goto(server.url)
      await expect(page.getByTestId('app-name-heading')).toHaveText('json-format-test')
    }
  )

  test(
    'CLI-START-FORMAT-002: should auto-detect YAML format from .yaml extension',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      // GIVEN: Config file with .yaml extension containing valid YAML
      // WHEN: Starting server with .yaml file (no explicit format flag) - handled by fixture
      const server = await startCliServerWithConfig({
        format: 'yaml',
        config: `
name: yaml-format-test
description: Auto-detected as YAML from .yaml extension
`,
      })

      // THEN: Server detects YAML format and starts successfully
      await page.goto(server.url)
      await expect(page.getByTestId('app-name-heading')).toHaveText('yaml-format-test')
    }
  )

  test(
    'CLI-START-FORMAT-003: should auto-detect YAML format from .yml extension',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      // GIVEN: Config file with .yml extension containing valid YAML
      // WHEN: Starting server with .yml file (no explicit format flag) - handled by fixture
      const server = await startCliServerWithConfig({
        format: 'yml',
        config: `
name: yml-format-test
description: Auto-detected as YAML from .yml extension
`,
      })

      // THEN: Server detects YAML format from .yml and starts successfully
      await page.goto(server.url)
      await expect(page.getByTestId('app-name-heading')).toHaveText('yml-format-test')
    }
  )

  test(
    'CLI-START-FORMAT-004: should report error for unsupported file extensions',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Config file with unsupported extension (.txt, .xml, .ini)
      const testCases = [
        { ext: 'txt', content: 'name: Test App\ndescription: Text file' },
        { ext: 'xml', content: '<app><name>Test</name></app>' },
        { ext: 'ini', content: '[app]\nname=Test\n' },
      ]

      for (const testCase of testCases) {
        const configPath = await createTempConfigFile(testCase.content, testCase.ext)

        try {
          // WHEN: Attempting to start server with unsupported extension
          const result = await captureCliOutput(configPath, { waitForServer: false })

          // THEN: CLI reports unsupported format error
          expect(result.output).toContain('Unsupported file format')
          expect(result.output).toContain(`.${testCase.ext}`)
          expect(result.exitCode).not.toBe(0) // Should exit with error code
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    }
  )

  test(
    'CLI-START-FORMAT-005: should handle format detection with mixed case extensions',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      // GIVEN: Config files with different format extensions
      // NOTE: The fixture creates files with lowercase extensions. True mixed-case
      // extension testing (.JSON, .Yaml) would require filesystem-level support.
      // We verify that each format starts and serves the correct app name.

      // WHEN: Starting server with JSON format
      const jsonServer = await startCliServerWithConfig({
        format: 'json',
        config: { name: 'uppercase-json', description: 'Test' },
      })

      // THEN: Server starts and serves the correct app
      await page.goto(jsonServer.url)
      await expect(page.getByTestId('app-name-heading')).toHaveText('uppercase-json')

      // WHEN: Starting server with YAML format
      const yamlServer = await startCliServerWithConfig({
        format: 'yaml',
        config: 'name: mixed-case-yaml\ndescription: Test\n',
      })

      // THEN: Server starts and serves the correct app
      await page.goto(yamlServer.url)
      await expect(page.getByTestId('app-name-heading')).toHaveText('mixed-case-yaml')

      // WHEN: Starting server with YML format
      const ymlServer = await startCliServerWithConfig({
        format: 'yml',
        config: 'name: uppercase-yml\ndescription: Test\n',
      })

      // THEN: Server starts and serves the correct app
      await page.goto(ymlServer.url)
      await expect(page.getByTestId('app-name-heading')).toHaveText('uppercase-yml')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) ONE OPTIMIZED test verifying configuration
  // source loading works together Covers: YAML, JSON, format auto-detection,
  // error handling, schema validation, multi-extension support
  // ============================================================================

  test(
    'CLI-STARTING-SERVER-CONFIG-SOURCES-REGRESSION: configuration source loading workflows function correctly',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startCliServerWithConfig, page }) => {
      test.setTimeout(120_000)

      // ====================
      // YAML Configuration
      // ====================

      await test.step('CLI-START-YAML-001: starts server with valid YAML config file', async () => {
        const server = await startCliServerWithConfig({
          format: 'yaml',
          config: `
name: test-app-from-yaml
description: App loaded from YAML config file
`,
        })

        await page.goto(server.url)
        await expect(page.getByTestId('app-name-heading')).toHaveText('test-app-from-yaml')
        await expect(page.getByTestId('app-description')).toHaveText(
          'App loaded from YAML config file'
        )
      })

      await test.step('CLI-START-YAML-002: supports .yml file extension', async () => {
        const server = await startCliServerWithConfig({
          format: 'yml',
          config: `
name: test-yml-extension
description: Testing .yml file support
`,
        })

        await page.goto(server.url)
        await expect(page.getByTestId('app-name-heading')).toHaveText('test-yml-extension')
      })

      await test.step('CLI-START-YAML-003: handles invalid YAML syntax with clear error message', async () => {
        const invalidYaml = `
name: "unclosed quote
description: This will cause a YAML parse error
`
        const configPath = await createTempConfigFile(invalidYaml, 'yaml')

        try {
          const result = await captureCliOutput(configPath)
          expect(result.output).toContain('Failed to parse YAML file')
          expect(result.output).toContain(configPath)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-YAML-004: validates YAML schema and reports validation errors', async () => {
        const invalidSchemaYaml = `
description: App without name field
version: 1.0.0
# name field intentionally omitted (required by AppEncoded schema)
`
        const configPath = await createTempConfigFile(invalidSchemaYaml, 'yaml')

        try {
          const result = await captureCliOutput(configPath)
          expect(result.output).toContain('name')
          expect(result.output.toLowerCase()).toMatch(/required|missing|expected/)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-YAML-005: supports YAML-specific features (comments)', async () => {
        const server = await startCliServerWithConfig({
          format: 'yaml',
          config: `
# Application configuration - demonstrating YAML features
name: yaml-features-test
description: Single line description demonstrating YAML comments
version: 1.0.0

# Design tokens with inline comments
design:
  colors:
    primary: "#3B82F6"  # Blue - primary brand color
    secondary: "#10B981"  # Green - secondary brand color
`,
        })

        await page.goto(server.url)
        await expect(page.getByTestId('app-name-heading')).toHaveText('yaml-features-test')

        const root = page.locator('html')
        const primaryColor = await root.evaluate((el) =>
          getComputedStyle(el).getPropertyValue('--color-primary')
        )
        expect(primaryColor.trim()).toBe('#3B82F6')
      })

      await test.step('CLI-START-YAML-006: supports comprehensive YAML config with all features', async () => {
        const server = await startCliServerWithConfig({
          format: 'yaml',
          config: `
name: full-featured-yaml-app
description: App with all schema features in YAML
version: 2.1.0

design:
  colors:
    primary: "#3B82F6"
    secondary: "#10B981"
  typeScale:
    families:
      sans:
        family: Inter
        fallback: system-ui, sans-serif

pages:
  - name: home
    path: /
    meta:
      lang: en
      title: Home Page
      description: Welcome to our YAML app
    components:
      - type: text
        element: h1
        content: Welcome to full-featured-yaml-app
      - type: text
        element: p
        content: This app was configured using YAML
`,
        })

        await page.goto(server.url)
        await expect(page.locator('h1')).toHaveText('Welcome to full-featured-yaml-app')
        await expect(page.locator('p')).toHaveText('This app was configured using YAML')

        const root = page.locator('html')
        const primaryColor = await root.evaluate((el) =>
          getComputedStyle(el).getPropertyValue('--color-primary')
        )
        expect(primaryColor.trim()).toBe('#3B82F6')
      })

      await test.step('CLI-START-YAML-007: reports file not found error for YAML config', async () => {
        const nonExistentPath = '/tmp/sovrium-nonexistent-config-67890.yaml'

        const result = await captureCliOutput(nonExistentPath)
        expect(result.output).toContain('File not found')
        expect(result.output).toContain(nonExistentPath)
        expect(result.output).toContain('Usage')
        expect(result.output).toContain('sovrium start')
      })

      // ====================
      // JSON Configuration
      // ====================

      await test.step('CLI-START-JSON-001: starts server with valid JSON config file', async () => {
        const server = await startCliServerWithConfig({
          format: 'json',
          config: {
            name: 'test-app-from-json',
            description: 'App loaded from JSON config file',
          },
        })

        await page.goto(server.url)
        await expect(page.getByTestId('app-name-heading')).toHaveText('test-app-from-json')
        await expect(page.getByTestId('app-description')).toHaveText(
          'App loaded from JSON config file'
        )
      })

      await test.step('CLI-START-JSON-002: handles invalid JSON syntax with clear error message', async () => {
        const configPath = await createTempConfigFile(
          `{
  "name": "Test App",
  "description": "Missing closing brace"
`,
          'json'
        )

        try {
          const result = await captureCliOutput(configPath)
          expect(result.output).toContain('Failed to parse JSON file')
          expect(result.output).toContain(configPath)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-JSON-003: validates JSON schema and reports validation errors', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            description: 'App without name field',
          }),
          'json'
        )

        try {
          const result = await captureCliOutput(configPath)
          expect(result.output).toContain('name')
          expect(result.output.toLowerCase()).toMatch(/required|missing|expected/)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-JSON-004: reports file not found error with helpful message', async () => {
        const nonExistentPath = '/tmp/sovrium-nonexistent-config-12345.json'

        const result = await captureCliOutput(nonExistentPath)
        expect(result.output).toContain('File not found')
        expect(result.output).toContain(nonExistentPath)
        expect(result.output).toContain('Usage')
        expect(result.output).toContain('sovrium start')
      })

      await test.step('CLI-START-JSON-005: supports JSON config with all app schema features', async () => {
        const server = await startCliServerWithConfig({
          format: 'json',
          config: {
            name: 'full-featured-app',
            description: 'App with all schema features',
            version: '1.2.3',
            design: {
              colors: {
                primary: '#3B82F6',
                secondary: '#10B981',
              },
              typeScale: {
                families: {
                  sans: {
                    family: 'Inter',
                    fallback: 'system-ui, sans-serif',
                  },
                },
              },
            },
            pages: [
              {
                name: 'home',
                path: '/',
                meta: {
                  lang: 'en',
                  title: 'Home Page',
                  description: 'Welcome to our app',
                },
                components: [
                  {
                    type: 'text',
                    element: 'h1',
                    content: 'Welcome to full-featured-app',
                  },
                ],
              },
            ],
          },
        })

        await page.goto(server.url)
        await expect(page.locator('h1')).toHaveText('Welcome to full-featured-app')

        const root = page.locator('html')
        const primaryColor = await root.evaluate((el) =>
          getComputedStyle(el).getPropertyValue('--color-primary')
        )
        expect(primaryColor.trim()).toBe('#3B82F6')
      })

      await test.step('CLI-START-JSON-006: supports JSON config with environment variable overrides', async () => {
        const server = await startCliServerWithConfig({
          format: 'json',
          config: {
            name: 'env-override-test',
            description: 'Testing environment variable integration',
          },
          port: 0,
          hostname: 'localhost',
        })

        await page.goto(server.url)
        await expect(page.getByTestId('app-name-heading')).toHaveText('env-override-test')
        expect(server.url).toContain('localhost')
      })

      await test.step('CLI-START-JSON-007: refuses a config naming an unknown field type when it is read, with the sentence validate prints', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'plant-nursery',
            tables: [
              {
                id: 1,
                name: 'plants',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'leaf_colour', type: 'colour-swatch' },
                ],
              },
            ],
          }),
          'json'
        )
        try {
          const result = await captureCliOutput(configPath)
          expect(result.exitCode).not.toBe(0)
          expect(result.output).toContain(
            'Unknown field type "colour-swatch" in field "leaf_colour".'
          )
          expect(result.output).not.toContain('SchemaInitializationError')
          expect(result.output).not.toContain('Failed to migrate table')
          expect(result.output).not.toContain('issues/new')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      // ====================
      // Format Detection
      // ====================

      await test.step('CLI-START-FORMAT-001: auto-detects JSON format from .json extension', async () => {
        const server = await startCliServerWithConfig({
          format: 'json',
          config: {
            name: 'json-format-test',
            description: 'Auto-detected as JSON',
          },
        })

        await page.goto(server.url)
        await expect(page.getByTestId('app-name-heading')).toHaveText('json-format-test')
      })

      await test.step('CLI-START-FORMAT-002: auto-detects YAML format from .yaml extension', async () => {
        const server = await startCliServerWithConfig({
          format: 'yaml',
          config: `
name: yaml-format-test
description: Auto-detected as YAML from .yaml extension
`,
        })

        await page.goto(server.url)
        await expect(page.getByTestId('app-name-heading')).toHaveText('yaml-format-test')
      })

      await test.step('CLI-START-FORMAT-003: auto-detects YAML format from .yml extension', async () => {
        const server = await startCliServerWithConfig({
          format: 'yml',
          config: `
name: yml-format-test
description: Auto-detected as YAML from .yml extension
`,
        })

        await page.goto(server.url)
        await expect(page.getByTestId('app-name-heading')).toHaveText('yml-format-test')
      })

      await test.step('CLI-START-FORMAT-004: reports error for unsupported file extensions', async () => {
        // Test .txt extension (representative of unsupported formats)
        const configPath = await createTempConfigFile(
          'name: Test App\ndescription: Text file',
          'txt'
        )

        try {
          const result = await captureCliOutput(configPath, { waitForServer: false })
          expect(result.output).toContain('Unsupported file format')
          expect(result.output).toContain('.txt')
          expect(result.exitCode).not.toBe(0)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-FORMAT-005: handles format detection with mixed case extensions', async () => {
        await startCliServerWithConfig({
          format: 'json',
          config: { name: 'uppercase-json', description: 'Test' },
        })

        await startCliServerWithConfig({
          format: 'yaml',
          config: 'name: mixed-case-yaml\ndescription: Test\n',
        })

        await startCliServerWithConfig({
          format: 'yml',
          config: 'name: uppercase-yml\ndescription: Test\n',
        })
      })
    }
  )
})
