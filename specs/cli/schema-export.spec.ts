/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for CLI Schema Export
 *
 * Source: docs/user-stories/as-developer/cli/schema-export.md
 *
 * Three sub-stories: export to stdout (CLI-SCHEMA-001..003), export to a file
 * (CLI-SCHEMA-004..005), post-processing (CLI-SCHEMA-006..007).
 */

// ─── Per-key schema files (CLI-SCHEMA-008..011) ──────────────────────────────

/**
 * Where `sovrium schema --output <dir>/app.json` writes its split companions:
 * `<dir>/app.index.json`, the entry point, and `<dir>/app/<key>.json`, one per
 * top-level key of the config.
 *
 * The full `app.json` is unchanged by it. The split exists for editors: a
 * `$ref` partial such as `tables.yaml` holds ONE section of the config, and the
 * full schema describes the whole file, so a partial cannot be pointed at it.
 * `app/tables.json` describes exactly what that partial holds.
 */
const splitSchemaPaths = (workspace: string) => ({
  full: join(workspace, 'app.json'),
  index: join(workspace, 'app.index.json'),
  dir: join(workspace, 'app'),
  key: (name: string) => join(workspace, 'app', `${name}.json`),
})

/** Run `sovrium schema --output <workspace>/app.json` in a fresh workspace. */
const writeSplitSchema = async (): Promise<{
  readonly workspace: string
  readonly exitCode: number | null
  readonly stderr: string
}> => {
  const workspace = await mkdtemp(join(tmpdir(), 'sovrium-schema-split-'))
  const { exitCode, stderr } = await captureCliCommand(
    'schema',
    ['--output', join(workspace, 'app.json')],
    { timeout: 120_000 }
  )
  return { workspace, exitCode, stderr }
}

const readJson = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>

/** Every JSON file under `dir`, recursively. */
const jsonFilesUnder = (dir: string): readonly string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf-8' })
    .filter((entry) => entry.endsWith('.json'))
    .map((entry) => join(dir, entry))

/** Every `$ref` string anywhere in a schema document. */
const refsIn = (node: unknown): readonly string[] => {
  if (node === null || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap(refsIn)
  return Object.entries(node).flatMap(([key, value]) =>
    key === '$ref' && typeof value === 'string' ? [value] : refsIn(value)
  )
}

/**
 * A position in a schema document: the file it lives in, its JSON Pointer, and
 * the node there.
 */
interface SchemaCursor {
  readonly file: string
  readonly pointer: string
  readonly node: unknown
}

/** Keywords that hold DATA, not schemas — a `$ref` inside them is an example's text. */
const DATA_KEYWORDS = new Set(['enum', 'const', 'examples', 'default'])

/**
 * Keywords that name or bundle a document rather than constrain a value. A split
 * file legitimately differs from the full one there: it may have no `$id`, and
 * its `$defs` hold a different subset.
 */
const DOCUMENT_KEYWORDS = new Set(['$defs', '$id', '$schema'])

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * Follow one `$ref` from `from`, on disk. A relative file part resolves against
 * the directory of the file holding the reference — which is what an editor
 * does once the document declares no absolute `$id`.
 */
const resolveSchemaRef = (
  from: SchemaCursor,
  ref: string,
  load: (file: string) => unknown
): SchemaCursor => {
  const [filePart = '', fragment = ''] = ref.split('#')
  const file = filePart === '' ? from.file : resolve(dirname(from.file), decodeURI(filePart))
  const node = fragment
    .split('/')
    .slice(1)
    .map((segment) => decodeURIComponent(segment).replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce<unknown>(
      (current, segment) => (isObject(current) ? current[segment] : undefined),
      load(file)
    )
  if (node === undefined) {
    throw new Error(`$ref "${ref}" in ${from.file} at ${from.pointer || '/'} does not resolve`)
  }
  return { file, pointer: fragment, node }
}

/**
 * The differences between two schema graphs that would make a validator treat
 * a value differently, or an editor show different help.
 *
 * WHY A GRAPH COMPARISON AND NOT A VALIDATOR. The schema is draft 2020-12 and
 * the dependency tree holds no 2020-12 validator (the one `ajv` present is a
 * transitive draft-07 copy, and importing it would make the suite depend on
 * ESLint's internals). A comparison is the stronger check anyway: two documents
 * whose every reachable keyword is equal, with `$ref`s followed on both sides,
 * accept exactly the same values under ANY conforming validator, and show the
 * same `description` on hover — while a sample of valid and invalid values only
 * proves the sample.
 *
 * A node that is nothing but a `$ref` is followed transparently, so a split file
 * may point at a shared definition where the full one points at its own copy.
 * Recursion — a component's `children` are components — terminates on the pair
 * of positions already compared.
 */
const schemaGraphDifferences = (left: SchemaCursor, right: SchemaCursor): readonly string[] => {
  const cache = new Map<string, unknown>()
  const load = (file: string): unknown => {
    if (!cache.has(file)) {
      if (!existsSync(file)) throw new Error(`$ref names a file that was not written: ${file}`)
      cache.set(file, JSON.parse(readFileSync(file, 'utf-8')))
    }
    return cache.get(file)
  }
  const seen = new Set<string>()
  const differences: string[] = []

  const follow = (cursor: SchemaCursor): SchemaCursor => {
    let current = cursor
    for (let hops = 0; hops < 64; hops++) {
      const { node } = current
      const onlyRef =
        isObject(node) &&
        typeof node['$ref'] === 'string' &&
        Object.keys(node).every((key) => key === '$ref' || DOCUMENT_KEYWORDS.has(key))
      if (!onlyRef) return current
      current = resolveSchemaRef(current, node['$ref'] as string, load)
    }
    throw new Error(`$ref chain longer than 64 hops from ${cursor.file}#${cursor.pointer}`)
  }

  const child = (cursor: SchemaCursor, key: string | number, node: unknown): SchemaCursor => ({
    file: cursor.file,
    pointer: `${cursor.pointer}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`,
    node,
  })

  const compare = (a: SchemaCursor, b: SchemaCursor, where: string): void => {
    if (differences.length >= 10) return
    const l = follow(a)
    const r = follow(b)
    const pair = `${l.file}#${l.pointer}|${r.file}#${r.pointer}`
    if (seen.has(pair)) return
    seen.add(pair)

    if (Array.isArray(l.node) || Array.isArray(r.node)) {
      if (!Array.isArray(l.node) || !Array.isArray(r.node) || l.node.length !== r.node.length) {
        differences.push(`${where}: array shape differs`)
        return
      }
      const rightItems = r.node
      l.node.forEach((item, index) =>
        compare(child(l, index, item), child(r, index, rightItems[index]), `${where}[${index}]`)
      )
      return
    }
    if (!isObject(l.node) || !isObject(r.node)) {
      if (l.node !== r.node) {
        differences.push(`${where}: ${JSON.stringify(l.node)} != ${JSON.stringify(r.node)}`)
      }
      return
    }
    const leftNode = l.node
    const rightNode = r.node
    const keys = new Set(
      [...Object.keys(leftNode), ...Object.keys(rightNode)].filter(
        (key) => !DOCUMENT_KEYWORDS.has(key)
      )
    )
    for (const key of keys) {
      if (!(key in leftNode) || !(key in rightNode)) {
        differences.push(`${where}: keyword "${key}" present on one side only`)
        continue
      }
      const lv = leftNode[key]
      const rv = rightNode[key]
      if (DATA_KEYWORDS.has(key)) {
        if (JSON.stringify(lv) !== JSON.stringify(rv)) differences.push(`${where}.${key}: differs`)
      } else if (key === '$ref' && typeof lv === 'string' && typeof rv === 'string') {
        compare(resolveSchemaRef(l, lv, load), resolveSchemaRef(r, rv, load), `${where}.$ref`)
      } else {
        compare(child(l, key, lv), child(r, key, rv), `${where}.${key}`)
      }
    }
  }

  compare(left, right, '')
  return differences
}

/** The top-level keys of the config, read off the full schema rather than listed by hand. */
const topLevelKeys = (full: Record<string, unknown>): readonly string[] =>
  Object.keys((full['properties'] ?? {}) as Record<string, unknown>)

test.describe('US-CLI-SCHEMA-EXPORT: Schema Export', () => {
  // -------------------------------------------------------------------------
  // Sub-story: Export Schema to Stdout (CLI-SCHEMA-001..003)
  // -------------------------------------------------------------------------
  test.describe('Export Schema to Stdout', () => {
    test(
      'CLI-SCHEMA-001: should print valid JSON Schema to stdout',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The CLI schema command is available
        // WHEN: The schema command is executed
        const { stdout, exitCode } = await captureCliCommand('schema')

        // THEN: It exits successfully and outputs a valid JSON object
        expect(exitCode).toBe(0)
        const schema = JSON.parse(stdout)
        expect(schema).toBeDefined()
        expect(typeof schema).toBe('object')
      }
    )

    test(
      'CLI-SCHEMA-002: should include $schema and $id metadata',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The CLI schema command is available
        // WHEN: The schema command is executed and parsed
        const { stdout } = await captureCliCommand('schema')
        const schema = JSON.parse(stdout)

        // THEN: The schema includes standard JSON Schema metadata fields.
        // The dialect is draft-2020-12 — Effect 4's native output, published
        // as-is rather than translated back to draft-07 (ADR-026).
        expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
        expect(schema.$id).toBe('https://sovrium.com/schema/app.json')
      }
    )

    test(
      'CLI-SCHEMA-003: should output well-formed JSON parseable by JSON.parse',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The CLI schema command is available
        // WHEN: The schema command is executed
        const { stdout, exitCode } = await captureCliCommand('schema')

        // THEN: The output is valid JSON that can be parsed without errors
        expect(exitCode).toBe(0)
        expect(() => JSON.parse(stdout)).not.toThrow()
      }
    )
  })

  // -------------------------------------------------------------------------
  // Sub-story: Export Schema to File (CLI-SCHEMA-004..005)
  // -------------------------------------------------------------------------
  test.describe('Export Schema to File', () => {
    test(
      'CLI-SCHEMA-004: should write schema to file with --output flag',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A temporary directory for output
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-schema-test-'))
        const outputPath = join(tempDir, 'app.schema.json')

        try {
          // WHEN: The schema command is executed with --output flag
          const { exitCode } = await captureCliCommand('schema', ['--output', outputPath])

          // THEN: It exits successfully and the file contains valid JSON Schema
          expect(exitCode).toBe(0)
          const content = await readFile(outputPath, 'utf-8')
          const schema = JSON.parse(content)
          expect(schema.$schema).toBeDefined()
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-SCHEMA-005: should create parent directories for --output path',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A temporary directory with nested non-existent subdirectories
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-schema-test-'))
        const outputPath = join(tempDir, 'nested', 'deep', 'app.schema.json')

        try {
          // WHEN: The schema command is executed with --output pointing to nested path
          const { exitCode } = await captureCliCommand('schema', ['--output', outputPath])

          // THEN: It exits successfully and creates all parent directories
          expect(exitCode).toBe(0)
          const content = await readFile(outputPath, 'utf-8')
          expect(() => JSON.parse(content)).not.toThrow()
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      }
    )
  })

  // -------------------------------------------------------------------------
  // Sub-story: Schema Post-Processing (CLI-SCHEMA-006..007)
  // -------------------------------------------------------------------------
  test.describe('Schema Post-Processing', () => {
    test(
      'CLI-SCHEMA-006: should not contain empty patternProperties keys',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The CLI schema command is available
        // WHEN: The schema command is executed
        const { stdout } = await captureCliCommand('schema')

        // THEN: The output does not contain empty-string pattern property keys
        expect(stdout).not.toContain('"": {')
      }
    )

    test(
      'CLI-SCHEMA-007: should strip constraint titles from output',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The CLI schema command is available
        // WHEN: The schema command is executed and parsed
        const { stdout } = await captureCliCommand('schema')
        const schema = JSON.parse(stdout)

        // THEN: No constraint-pattern titles remain in the schema
        const hasConstraintTitle = (node: unknown): boolean => {
          if (node === null || typeof node !== 'object') return false
          if (Array.isArray(node)) return node.some(hasConstraintTitle)
          const obj = node as Record<string, unknown>
          if (
            typeof obj['title'] === 'string' &&
            /^(maxLength|minLength|minItems|maxItems|nonEmptyString|nonEmpty|int)\b/.test(
              obj['title']
            )
          ) {
            return true
          }
          return Object.values(obj).some(hasConstraintTitle)
        }

        expect(hasConstraintTitle(schema)).toBe(false)
      }
    )
  })

  // -------------------------------------------------------------------------
  // Sub-story: Per-key schema files for editors (CLI-SCHEMA-008..011)
  // -------------------------------------------------------------------------
  test.describe('Write Per-Key Schema Files Beside the Full Schema', () => {
    test(
      'CLI-SCHEMA-008: should write app.index.json and one file per top-level key, leaving app.json unchanged',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(180_000)
        // GIVEN: an empty workspace
        const { workspace, exitCode, stderr } = await writeSplitSchema()
        try {
          const paths = splitSchemaPaths(workspace)
          // WHEN: `sovrium schema --output <workspace>/app.json` has run, and
          //       `sovrium schema` has printed the full schema to stdout
          const { stdout } = await captureCliCommand('schema', [], { timeout: 120_000 })

          // THEN: the full file is byte-for-byte what stdout prints — the split
          //       adds files, it does not change the one editors already use
          expect(exitCode, stderr).toBe(0)
          expect(readFileSync(paths.full, 'utf-8')).toBe(stdout)

          // AND: the entry point and one file per top-level key exist and parse
          expect(existsSync(paths.index), `${paths.index} was not written`).toBe(true)
          expect(() => readJson(paths.index)).not.toThrow()
          const keys = topLevelKeys(readJson(paths.full))
          expect(keys).toContain('tables')
          expect(keys).toContain('pages')
          const missing = keys.filter((key) => !existsSync(paths.key(key)))
          expect(missing, `no per-key file for these top-level keys`).toEqual([])
          for (const key of keys) {
            expect(() => readJson(paths.key(key)), `app/${key}.json does not parse`).not.toThrow()
          }
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-SCHEMA-009: should make app.index.json describe the whole config exactly as app.json does',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(180_000)
        // GIVEN: the full schema and its split companions, written together
        const { workspace, exitCode, stderr } = await writeSplitSchema()
        try {
          expect(exitCode, stderr).toBe(0)
          const paths = splitSchemaPaths(workspace)
          const full = readJson(paths.full)
          const index = readJson(paths.index)

          // WHEN: each top-level key of the entry point is read
          const properties = (index['properties'] ?? {}) as Record<string, unknown>

          // THEN: it is a reference to that key's own file, relative to the
          //       entry point, so an editor resolves it on disk
          for (const key of topLevelKeys(full)) {
            expect(properties[key], `app.index.json does not point "${key}" at its file`).toEqual({
              $ref: `app/${key}.json`,
            })
          }

          // AND: following those references, the entry point accepts exactly
          //      what the full schema accepts — required keys, unknown-key
          //      refusal, every section, every description
          const differences = schemaGraphDifferences(
            { file: paths.index, pointer: '', node: index },
            { file: paths.full, pointer: '', node: full }
          )
          expect(differences, 'app.index.json diverges from app.json').toEqual([])
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-SCHEMA-010: should make each per-key file validate its section exactly as app.json does',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(180_000)
        // GIVEN: the full schema and its split companions, written together
        const { workspace, exitCode, stderr } = await writeSplitSchema()
        try {
          expect(exitCode, stderr).toBe(0)
          const paths = splitSchemaPaths(workspace)
          const full = readJson(paths.full)
          const fullProperties = (full['properties'] ?? {}) as Record<string, unknown>

          // WHEN: each per-key file is compared with that key's schema inside
          //       app.json, following every reference on both sides
          // THEN: they are the same schema — a `tables.yaml` partial gets the
          //       same checks and the same hover help from `app/tables.json` as
          //       the `tables` key gets from the full file
          for (const key of topLevelKeys(full)) {
            const differences = schemaGraphDifferences(
              { file: paths.key(key), pointer: '', node: readJson(paths.key(key)) },
              { file: paths.full, pointer: `/properties/${key}`, node: fullProperties[key] }
            )
            expect(
              differences,
              `app/${key}.json diverges from app.json#/properties/${key}`
            ).toEqual([])
          }

          // AND: no split file sends an editor to the network — no reference is
          //      an absolute URL, and no file declares an absolute `$id` that a
          //      relative reference would be resolved against
          const splitFiles = [paths.index, ...jsonFilesUnder(paths.dir)]
          for (const file of splitFiles) {
            const document = readJson(file)
            expect(String(document['$id'] ?? ''), `${file} declares an absolute $id`).not.toMatch(
              /^[a-z][a-z0-9+.-]*:/i
            )
            const absolute = refsIn(document).filter((ref) => /^[a-z][a-z0-9+.-]*:/i.test(ref))
            expect(absolute, `${file} references the network`).toEqual([])
          }
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-SCHEMA-011: should keep the split files within 10 percent of the full schema size and write nothing in stdout mode',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(180_000)
        // GIVEN: the full schema and its split companions, written together
        const { workspace, exitCode, stderr } = await writeSplitSchema()
        const quiet = await mkdtemp(join(tmpdir(), 'sovrium-schema-stdout-'))
        try {
          expect(exitCode, stderr).toBe(0)
          const paths = splitSchemaPaths(workspace)

          // WHEN: the split files are weighed against the full schema
          const fullBytes = statSync(paths.full).size
          const splitBytes = [paths.index, ...jsonFilesUnder(paths.dir)].reduce(
            (total, file) => total + statSync(file).size,
            0
          )

          // THEN: together they weigh at most 10 % more than app.json — shared
          //       definitions are referenced between files, never copied into
          //       every key that uses them
          expect(
            splitBytes,
            `split files weigh ${splitBytes} bytes against ${fullBytes} for app.json`
          ).toBeLessThanOrEqual(Math.floor(fullBytes * 1.1))

          // AND: `sovrium schema` without `--output` prints and writes nothing
          const { exitCode: stdoutExit } = await captureCliCommand('schema', [], {
            cwd: quiet,
            timeout: 120_000,
          })
          expect(stdoutExit).toBe(0)
          expect(readdirSync(quiet)).toEqual([])
        } finally {
          await rm(workspace, { recursive: true, force: true })
          await rm(quiet, { recursive: true, force: true })
        }
      }
    )
  })

  // -------------------------------------------------------------------------
  // Combined regression: full schema-export workflow
  // -------------------------------------------------------------------------
  test(
    'CLI-SCHEMA-EXPORT-REGRESSION: full schema-export workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // The per-key steps write and walk the whole split schema.
      test.setTimeout(300_000)

      await test.step('CLI-SCHEMA-001: should print valid JSON Schema to stdout', async () => {
        const { stdout, exitCode } = await captureCliCommand('schema')
        expect(exitCode).toBe(0)
        const schema = JSON.parse(stdout)
        expect(schema).toBeDefined()
        expect(typeof schema).toBe('object')
      })

      await test.step('CLI-SCHEMA-002: should include $schema and $id metadata', async () => {
        const { stdout } = await captureCliCommand('schema')
        const schema = JSON.parse(stdout)
        expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
        expect(schema.$id).toBe('https://sovrium.com/schema/app.json')
      })

      await test.step('CLI-SCHEMA-003: should output well-formed JSON', async () => {
        const { stdout, exitCode } = await captureCliCommand('schema')
        expect(exitCode).toBe(0)
        expect(() => JSON.parse(stdout)).not.toThrow()
      })

      await test.step('CLI-SCHEMA-004: should write schema to file with --output flag', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-schema-test-'))
        const outputPath = join(tempDir, 'app.schema.json')

        try {
          const { exitCode } = await captureCliCommand('schema', ['--output', outputPath])
          expect(exitCode).toBe(0)
          const content = await readFile(outputPath, 'utf-8')
          const schema = JSON.parse(content)
          expect(schema.$schema).toBeDefined()
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-SCHEMA-005: should create parent directories for --output path', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-schema-test-'))
        const outputPath = join(tempDir, 'nested', 'deep', 'app.schema.json')

        try {
          const { exitCode } = await captureCliCommand('schema', ['--output', outputPath])
          expect(exitCode).toBe(0)
          const content = await readFile(outputPath, 'utf-8')
          expect(() => JSON.parse(content)).not.toThrow()
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-SCHEMA-006: should not contain empty patternProperties keys', async () => {
        const { stdout } = await captureCliCommand('schema')
        expect(stdout).not.toContain('"": {')
      })

      await test.step('CLI-SCHEMA-007: should strip constraint titles from output', async () => {
        const { stdout } = await captureCliCommand('schema')
        const schema = JSON.parse(stdout)

        const hasConstraintTitle = (node: unknown): boolean => {
          if (node === null || typeof node !== 'object') return false
          if (Array.isArray(node)) return node.some(hasConstraintTitle)
          const obj = node as Record<string, unknown>
          if (
            typeof obj['title'] === 'string' &&
            /^(maxLength|minLength|minItems|maxItems|nonEmptyString|nonEmpty|int)\b/.test(
              obj['title']
            )
          ) {
            return true
          }
          return Object.values(obj).some(hasConstraintTitle)
        }

        expect(hasConstraintTitle(schema)).toBe(false)
      })

      {
        const { workspace, exitCode, stderr } = await writeSplitSchema()
        const quiet = await mkdtemp(join(tmpdir(), 'sovrium-schema-stdout-'))
        try {
          const paths = splitSchemaPaths(workspace)

          await test.step('CLI-SCHEMA-EXPORT-REGRESSION-2: the full schema is joined by an entry point and one equivalent file per top-level key — CLI-SCHEMA-008: app.index.json and one file per key are written, app.json unchanged', async () => {
            expect(exitCode, stderr).toBe(0)
            const { stdout } = await captureCliCommand('schema', [], {
              cwd: quiet,
              timeout: 120_000,
            })
            expect(readFileSync(paths.full, 'utf-8')).toBe(stdout)
            expect(existsSync(paths.index)).toBe(true)
            const keys = topLevelKeys(readJson(paths.full))
            expect(keys.filter((key) => !existsSync(paths.key(key)))).toEqual([])
          })

          await test.step('CLI-SCHEMA-009: app.index.json describes the config exactly as app.json does', async () => {
            const full = readJson(paths.full)
            const index = readJson(paths.index)
            const properties = (index['properties'] ?? {}) as Record<string, unknown>
            for (const key of topLevelKeys(full)) {
              expect(properties[key]).toEqual({ $ref: `app/${key}.json` })
            }
            expect(
              schemaGraphDifferences(
                { file: paths.index, pointer: '', node: index },
                { file: paths.full, pointer: '', node: full }
              )
            ).toEqual([])
          })

          await test.step('CLI-SCHEMA-010: each per-key file validates its section exactly as app.json does', async () => {
            const full = readJson(paths.full)
            const fullProperties = (full['properties'] ?? {}) as Record<string, unknown>
            for (const key of topLevelKeys(full)) {
              expect(
                schemaGraphDifferences(
                  { file: paths.key(key), pointer: '', node: readJson(paths.key(key)) },
                  { file: paths.full, pointer: `/properties/${key}`, node: fullProperties[key] }
                ),
                `app/${key}.json`
              ).toEqual([])
            }
            for (const file of [paths.index, ...jsonFilesUnder(paths.dir)]) {
              expect(
                refsIn(readJson(file)).filter((ref) => /^[a-z][a-z0-9+.-]*:/i.test(ref))
              ).toEqual([])
            }
          })

          await test.step('CLI-SCHEMA-011: split files stay within 10 percent of app.json and stdout mode writes nothing', async () => {
            const fullBytes = statSync(paths.full).size
            const splitBytes = [paths.index, ...jsonFilesUnder(paths.dir)].reduce(
              (total, file) => total + statSync(file).size,
              0
            )
            expect(splitBytes).toBeLessThanOrEqual(Math.floor(fullBytes * 1.1))
            expect(readdirSync(quiet)).toEqual([])
          })
        } finally {
          await rm(workspace, { recursive: true, force: true })
          await rm(quiet, { recursive: true, force: true })
        }
      }
    }
  )
})
