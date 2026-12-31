/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { parseFeatureTableRow, parseFeaturesMd, updateFeaturesMd } from './features-parser'

const SAMPLE_FEATURES = `# Sovrium Feature Overview

## Feature Domains

### As a Developer

#### 1. App Schema & Metadata

**Goal**: Define application identity.
**Directory**: \`docs/user-stories/as-developer/app-schema/\` (2 files)

| Feature                        | Description                                                    | Phase | Priority | Status                                         | Progress |
| ------------------------------ | -------------------------------------------------------------- | ----- | -------- | ---------------------------------------------- | -------- |
| App name, version, description | Core metadata properties for app identity                      | 0     | 0        | Covered (US-APP-SCHEMA-APP-METADATA)           | 5/5      |
| JSON Schema generation         | Draft-07 schema for VS Code IntelliSense and config validation | 0     | 1        | Covered (US-APP-SCHEMA-JSON-SCHEMA-GENERATION) | 3/3      |

---

#### 2. Authentication

**Goal**: Provide flexible, secure authentication.
**Directory**: \`docs/user-stories/as-developer/authentication/\` (11 files)

| Feature                       | Description                                                                   | Phase | Priority | Status                                 | Progress |
| ----------------------------- | ----------------------------------------------------------------------------- | ----- | -------- | -------------------------------------- | -------- |
| Auth strategies configuration | Define typed authentication strategies as a list                              | 0     | 0        | Covered (US-AUTH-AUTH-STRATEGIES)      | 4/4      |
| Email/password auth           | Registration, sign-in, credential validation                                  | 0     | 1        | Covered (US-AUTH-EMAIL-PASSWORD-AUTH)  | 6/6      |
| Groups                        | Named groups with many-to-many membership, group-based table/page permissions | 2     | 2        | Specified (US-AUTH-GROUPS)             | 0/3      |

<!-- priority:depends_on US-APP-SCHEMA-APP-METADATA -->

**Cross-feature dependencies**:

- Tables (permissions depend on roles and groups)
- Pages (access control, auth components)
`

const SAMPLE_FEATURES_6COL = `#### 1. App Schema & Metadata

| Feature                        | Description                                                    | Phase | Priority | Status                                         | Progress |
| ------------------------------ | -------------------------------------------------------------- | ----- | -------- | ---------------------------------------------- | -------- |
| App name, version, description | Core metadata properties for app identity                      | 0     | 0        | Covered (US-APP-SCHEMA-APP-METADATA)           | 5/5      |
| JSON Schema generation         | Draft-07 schema for VS Code IntelliSense and config validation | 0     | 1        | Covered (US-APP-SCHEMA-JSON-SCHEMA-GENERATION) | 3/3      |
`

describe('parseFeaturesMd', () => {
  test('parses entries across multiple domain sections', () => {
    const result = parseFeaturesMd(SAMPLE_FEATURES)
    expect(result.entries).toHaveLength(5)

    const first = result.entries[0]!
    expect(first.usId).toBe('US-APP-SCHEMA-APP-METADATA')
    expect(first.feature).toBe('App name, version, description')
    expect(first.phase).toBe(0)
    expect(first.status).toBe('Covered')
    expect(first.priority).toBe(0)
    expect(first.progress).toBe('5/5')
    expect(first.domain).toBe('App Schema & Metadata')
  })

  test('parses priority and progress columns', () => {
    const result = parseFeaturesMd(SAMPLE_FEATURES_6COL)
    expect(result.entries).toHaveLength(2)

    const first = result.entries[0]!
    expect(first.usId).toBe('US-APP-SCHEMA-APP-METADATA')
    expect(first.priority).toBe(0)
    expect(first.progress).toBe('5/5')

    const second = result.entries[1]!
    expect(second.priority).toBe(1)
    expect(second.progress).toBe('3/3')
  })

  test('parses dependency comments', () => {
    const result = parseFeaturesMd(SAMPLE_FEATURES)
    expect(result.dependencies).toHaveLength(1)

    const dep = result.dependencies[0]!
    expect(dep.domain).toBe('Authentication')
    expect(dep.dependsOn).toEqual(['US-APP-SCHEMA-APP-METADATA'])
  })

  test('parses multiple dependency US-IDs', () => {
    const content = `#### 1. Test Domain

| Feature | Description | Phase | Priority | Status | Progress |
| ------- | ----------- | ----- | -------- | ------ | -------- |
| Feat A  | Desc A      | 0     | 0        | Covered (US-TEST-A) | 1/1 |

<!-- priority:depends_on US-FOO, US-BAR, US-BAZ -->

**Cross-feature dependencies**:
- Foo, Bar, Baz
`
    const result = parseFeaturesMd(content)
    expect(result.dependencies[0]!.dependsOn).toEqual(['US-FOO', 'US-BAR', 'US-BAZ'])
  })

  test('tracks correct domain for each entry', () => {
    const result = parseFeaturesMd(SAMPLE_FEATURES)
    const domains = [...new Set(result.entries.map((e) => e.domain))]
    expect(domains).toEqual(['App Schema & Metadata', 'Authentication'])
  })

  test('a lettered heading (#### 20a.) opens its own domain', () => {
    // Folding `20a` into `20` would attach 20a's dependency comment to every
    // feature of 20 — including the one it depends on — which is a cycle for the
    // priority compiler.
    const content = `#### 20. AI Configuration

| Feature | Description | Phase | Priority | Status | Progress |
| ------- | ----------- | ----- | -------- | ------ | -------- |
| Config  | Desc        | 0     | 0        | Covered (US-AI-CONFIGURATION) | 1/1 |

#### 20a. AI Eco Provider Routing

| Feature | Description | Phase | Priority | Status | Progress |
| ------- | ----------- | ----- | -------- | ------ | -------- |
| Routing | Desc        | 0     | 0        | Covered (US-AI-ECO-ROUTING) | 1/1 |

<!-- priority:depends_on US-AI-CONFIGURATION -->
`
    const result = parseFeaturesMd(content)
    expect(result.entries.map((e) => [e.usId, e.domain])).toEqual([
      ['US-AI-CONFIGURATION', 'AI Configuration'],
      ['US-AI-ECO-ROUTING', 'AI Eco Provider Routing'],
    ])
    expect(result.dependencies[0]?.domain).toBe('AI Eco Provider Routing')
  })

  test('parses different phases correctly', () => {
    const result = parseFeaturesMd(SAMPLE_FEATURES)
    const groupsEntry = result.entries.find((e) => e.usId === 'US-AUTH-GROUPS')
    expect(groupsEntry?.phase).toBe(2)
    expect(groupsEntry?.status).toBe('Specified')
  })

  test('skips rows without US-ID (category headers)', () => {
    const content = `#### 1. Pages

| Feature                                  | Description | Phase | Priority | Status | Progress |
| ---------------------------------------- | ----------- | ----- | -------- | ------ | -------- |
| **Layout** (\`layout/\`)                 |             |       |          |        |          |
| Navigation                               | Section nav | 0     | 0        | Covered (US-PAGES-NAVIGATION) | 2/2 |
`
    const result = parseFeaturesMd(content)
    // Only the Navigation row should be parsed (Layout header has no phase/status)
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.usId).toBe('US-PAGES-NAVIGATION')
  })

  test('returns empty for content with no feature tables', () => {
    const result = parseFeaturesMd('# Just a heading\n\nSome text.')
    expect(result.entries).toHaveLength(0)
    expect(result.dependencies).toHaveLength(0)
  })
})

describe('updateFeaturesMd', () => {
  test('updates priority and progress for matching US-IDs', () => {
    const updates = new Map([['US-APP-SCHEMA-APP-METADATA', { priority: 42, progress: '5/5' }]])

    const result = updateFeaturesMd(SAMPLE_FEATURES_6COL, updates)
    expect(result).toContain('42')
    expect(result).toContain('5/5')
  })

  test('leaves non-matching rows unchanged', () => {
    const updates = new Map([['US-NONEXISTENT', { priority: 99 }]])

    const result = updateFeaturesMd(SAMPLE_FEATURES_6COL, updates)
    expect(result).toBe(SAMPLE_FEATURES_6COL)
  })

  test('returns original content for empty updates', () => {
    const result = updateFeaturesMd(SAMPLE_FEATURES_6COL, new Map())
    expect(result).toBe(SAMPLE_FEATURES_6COL)
  })
})

describe('parseFeatureTableRow', () => {
  test('parses a full 6-column row', () => {
    expect(
      parseFeatureTableRow('| Kanban | Drag cards | 2 | 4 | Covered (US-PAGES-KANBAN) | 7/10 |')
    ).toEqual({
      feature: 'Kanban',
      description: 'Drag cards',
      phaseStr: '2',
      priorityStr: '4',
      status: 'Covered',
      usId: 'US-PAGES-KANBAN',
      progressStr: '7/10',
    })
  })

  test('accepts `-` as the priority and an omitted trailing pipe', () => {
    expect(parseFeatureTableRow('| Webhooks | Events | 3 | - | Planned |')).toEqual({
      feature: 'Webhooks',
      description: 'Events',
      phaseStr: '3',
      priorityStr: '-',
      status: 'Planned',
      usId: '',
      progressStr: '',
    })
  })

  test('rejects a row that does not open with a pipe', () => {
    expect(parseFeatureTableRow('Kanban | Drag cards | 2 | 4 | Covered (US-X) | 7/10 |')).toBeNull()
  })

  test('rejects a non-status word and a multi-digit phase', () => {
    expect(parseFeatureTableRow('| A | B | 2 | 4 | Shipped (US-X) | 7/10 |')).toBeNull()
    expect(parseFeatureTableRow('| A | B | 12 | 4 | Covered (US-X) | 7/10 |')).toBeNull()
  })

  test('rejects trailing content after the closing pipe', () => {
    expect(parseFeatureTableRow('| A | B | 2 | 4 | Covered (US-X) | 7/10 | extra')).toBeNull()
  })

  test('REGRESSION: a 2,000-char non-matching row parses in under a second, not in seconds', () => {
    // The regex this replaced took 7.97 SECONDS on the real 1,539-char spacer row
    // at docs/user-stories/FEATURES.md:177, because `\s*` and `[^|]+?` both match a
    // space and could split the same padding O(width^2) ways per cell. `^`-anchoring
    // did not save it. The budget is loose on purpose: this canary should report a
    // return of BACKTRACKING, not ordinary scheduling jitter.
    const wide = `|${' '.repeat(666)}|${' '.repeat(666)}|${' '.repeat(666)}|`
    expect(wide.length).toBeGreaterThan(2000)
    const started = Bun.nanoseconds()
    expect(parseFeatureTableRow(wide)).toBeNull()
    // A separation budget: the backtracking shape costs SECONDS at this width
    // and the linear parser microseconds, so one second tells them apart on a
    // loaded machine without measuring the machine.
    expect((Bun.nanoseconds() - started) / 1e6).toBeLessThan(1000)
  })
})
