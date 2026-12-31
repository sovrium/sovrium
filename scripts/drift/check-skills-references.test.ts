/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { LAYER_CHILDREN } from '../../eslint/layout'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  AGENT_BODY_MAX,
  auditAgentFile,
  auditFrontmatter,
  auditSkillsReferences,
  brokenReferenceLinks,
  docsRequestOf,
  docsRequestsIn,
  parseFrontmatter,
  runSkillsReferences,
  summaryLine,
  toolNamesIn,
  verbFinding,
  verbSpansIn,
  type CliVocabulary,
} from './check-skills-references'

const agent = (lines: readonly string[], body = 'Body.\n'): string =>
  `---\n${lines.join('\n')}\n---\n${body}`

describe('auditAgentFile', () => {
  const good = [
    'name: an-editor',
    'description: Use when x.',
    'model: inherit',
    'skills:',
    '  - a-skill',
  ]

  test('a well-formed agent file has no finding', () => {
    expect(auditAgentFile('an-editor', agent(good), ['a-skill'])).toEqual([])
  })

  test('name must be the stem', () => {
    expect(auditAgentFile('other', agent(good), ['a-skill'])).toEqual([
      '`name` is "an-editor", not its file stem "other"',
    ])
  })

  test('description must open "Use when" and fit 1024 characters', () => {
    const bad = good.map((l) => (l.startsWith('description') ? 'description: Edits configs.' : l))
    expect(auditAgentFile('an-editor', agent(bad), ['a-skill'])).toHaveLength(1)
    const long = good.map((l) =>
      l.startsWith('description') ? `description: Use when ${'x'.repeat(1020)}` : l
    )
    expect(auditAgentFile('an-editor', agent(long), ['a-skill'])).toHaveLength(1)
  })

  test('model must be exactly inherit, never an alias or an id', () => {
    for (const model of ['haiku', 'sonnet', 'claude-x-1']) {
      const pinned = good.map((l) => (l.startsWith('model') ? `model: ${model}` : l))
      expect(auditAgentFile('an-editor', agent(pinned), ['a-skill'])).toEqual([
        `\`model\` is ${JSON.stringify(model)} — a shipped agent file must say \`inherit\``,
      ])
    }
    const absent = good.filter((l) => !l.startsWith('model'))
    expect(auditAgentFile('an-editor', agent(absent), ['a-skill'])).toHaveLength(1)
  })

  test('every skills: entry must be a declared skill, and there must be one', () => {
    expect(auditAgentFile('an-editor', agent(good), ['b-skill'])).toEqual([
      '`skills:` names "a-skill", not a declared skill',
    ])
    const none = good.filter((l) => !l.includes('skill'))
    expect(auditAgentFile('an-editor', agent(none), ['a-skill'])).toHaveLength(1)
  })

  test(`the body is held at ${AGENT_BODY_MAX} lines`, () => {
    const at = `${Array.from({ length: AGENT_BODY_MAX }, () => 'x').join('\n')}`
    expect(auditAgentFile('an-editor', agent(good, at), ['a-skill'])).toEqual([])
    const over = `${at}\nx`
    expect(auditAgentFile('an-editor', agent(good, over), ['a-skill'])).toEqual([
      `the body is ${AGENT_BODY_MAX + 1} lines, over the ${AGENT_BODY_MAX}-line ceiling`,
    ])
  })

  test('no frontmatter is a finding', () => {
    expect(auditAgentFile('an-editor', 'Body only.\n', ['a-skill'])).toHaveLength(1)
  })
})

describe('auditFrontmatter', () => {
  const good = { name: 'a-skill', description: 'Use when x.', metadata: { author: 'sovrium' } }

  test('a well-formed skill has no finding and no note', () => {
    expect(auditFrontmatter('a-skill', good)).toEqual({ findings: [], notes: [] })
  })

  test('name must equal the directory, be kebab and fit 64 characters', () => {
    expect(auditFrontmatter('b-skill', good).findings).toHaveLength(1)
    expect(auditFrontmatter('A_Skill', { ...good, name: 'A_Skill' }).findings).toHaveLength(1)
    const long = 'a'.repeat(65)
    expect(auditFrontmatter(long, { ...good, name: long }).findings).toHaveLength(1)
  })

  test('description must be 1 to 1024 characters', () => {
    expect(auditFrontmatter('a-skill', { ...good, description: '' }).findings).toHaveLength(1)
    expect(
      auditFrontmatter('a-skill', { ...good, description: `Use when ${'x'.repeat(1016)}` }).findings
    ).toHaveLength(1)
  })

  test('a product version in the source is a finding — the verb stamps it', () => {
    const stamped = { ...good, metadata: { 'product-version': '0.28.0' } }
    expect(auditFrontmatter('a-skill', stamped).findings[0]).toContain('product-version')
  })

  test('an unknown key and a description not opening "Use when" are notes only', () => {
    const odd = { ...good, description: 'Helps with x.', 'allowed-tools': 'Bash' }
    const audit = auditFrontmatter('a-skill', odd)
    expect(audit.findings).toEqual([])
    expect(audit.notes).toHaveLength(2)
  })

  test('a SKILL.md without a frontmatter block is a finding', () => {
    expect(auditFrontmatter('a-skill', parseFrontmatter('# no header\n')).findings).toHaveLength(1)
  })
})

describe('docs invocations', () => {
  test('an inline span and a fenced line both become requests', () => {
    const found = docsRequestsIn(
      'Read `sovrium docs fields/text-fields`.\n\n```bash\nsovrium docs config pages[].meta.title --format json\n```\n'
    )
    expect(found.map((f) => f.request.args)).toEqual([
      ['config', 'pages[].meta.title'],
      ['fields/text-fields'],
    ])
    expect(found[0]?.request.format).toBe('json')
  })

  test('search and synopses are not resolved', () => {
    expect(
      docsRequestsIn(
        [
          '`sovrium docs search webhook`',
          '`sovrium docs config <path>`',
          '`sovrium docs components/<category>-components`',
          '`sovrium docs [address] [options]`',
          '`sovrium docs config pages[].meta.<key>`',
        ].join('\n')
      )
    ).toEqual([])
  })

  test('a non-docs sovrium command is not a docs request', () => {
    expect(docsRequestOf(['validate', 'app.yaml'])).toBeUndefined()
  })
})

describe('toolNamesIn', () => {
  test('reads concrete and placeholder-prefixed names; only the suffix is judged', () => {
    expect(
      toolNamesIn('`crm_config_validate`, `sovrium:<app>_config_list_files`, `x_config_delete`')
    ).toEqual([
      { name: 'crm_config_validate', published: true },
      { name: '<app>_config_list_files', published: true },
      { name: 'x_config_delete', published: false },
    ])
  })

  test('prose outside backticks is not read', () => {
    expect(toolNamesIn('the x_config_delete tool')).toEqual([])
  })
})

const vocabulary: CliVocabulary = {
  commands: new Set(['start', 'validate', 'library', 'docs', 'dev']),
  subverbs: new Map([['library', new Set(['list', 'search', 'show', 'add'])]]),
}

const findingsOf = (markdown: string): readonly (string | undefined)[] =>
  verbSpansIn(markdown)
    .map((span) => verbFinding(span, vocabulary))
    .filter((finding) => finding !== undefined)

describe('sovrium verb invocations', () => {
  test('inline spans and fenced lines are found, with their line numbers', () => {
    const spans = verbSpansIn(
      ['Run `sovrium validate`.', '', '```bash', 'sovrium dev --port 4000', '```'].join('\n')
    )
    expect(spans.map(({ line, command }) => [line, command])).toEqual([
      [1, 'validate'],
      [4, 'dev'],
    ])
  })

  test('an unknown verb is a finding naming the verb', () => {
    expect(findingsOf('Run `sovrium nosuchverb`.')).toEqual([
      '`sovrium nosuchverb` is not a command the CLI dispatches',
    ])
  })

  test('an unknown second word of a closed command is a finding; an open one is not', () => {
    expect(findingsOf('```\nsovrium library fetch x\n```')).toHaveLength(1)
    expect(findingsOf('`sovrium library search forms` `sovrium docs anything/at-all`')).toEqual([])
  })

  test('a synopsis is skipped at the word it leaves open', () => {
    expect(
      findingsOf('`sovrium <command>` `sovrium [command]` `sovrium library [subcommand]`')
    ).toEqual([])
  })

  test('a config positional resolves to the implicit start, and prose is not read', () => {
    expect(findingsOf('`sovrium app.yaml`, and the sovrium nosuchverb tool in prose')).toEqual([])
  })

  test('a fence opened with tildes is not closed by backticks', () => {
    const spans = verbSpansIn(['~~~', '```', 'sovrium nosuchverb', '~~~'].join('\n'))
    expect(spans.map(({ line }) => line)).toEqual([3])
  })
})

const exists = (path: string): boolean => path.endsWith('references/real.md')

describe('brokenReferenceLinks', () => {
  test('an existing one-level link passes; a missing or nested one does not', () => {
    expect(
      brokenReferenceLinks('/s', '[a](references/real.md) [b](./references/real.md#x)', exists)
    ).toEqual([])
    expect(brokenReferenceLinks('/s', '[a](references/gone.md)', exists)).toHaveLength(1)
    expect(brokenReferenceLinks('/s', '[a](references/deep/real.md)', exists)).toHaveLength(1)
  })
})

describe('the real tree', () => {
  test(
    'passes, with its canaries, and walks every declared skill',
    async () => {
      const outcome = await runSkillsReferences()
      expect(outcome.ok).toBe(true)
      const audit = await auditSkillsReferences()
      // The count is the declared list's, never a literal: adding a shipped
      // skill to LAYER_CHILDREN.skills must not redden this test.
      const declared = (LAYER_CHILDREN['skills'] ?? []).length
      expect(declared).toBeGreaterThan(0)
      expect(audit.skills).toBe(declared)
      expect(audit.agents).toBe(1)
      expect(summaryLine(audit)).toMatch(
        new RegExp(
          `^Skills Reference Drift — walked ${declared} skills and 1 agent file\\(s\\) \\(\\d+ files\\), resolved \\d+ docs addresses, \\d+ tool names, \\d+ sovrium invocations; 0 findings$`
        )
      )
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'a declared skill that is absent, and an undeclared one, are both findings',
    async () => {
      const audit = await auditSkillsReferences(undefined, ['sovrium-app', 'ghost-skill'])
      const paths = audit.findings.map((f) => f.path)
      expect(paths).toContain('src/skills/ghost-skill')
      expect(paths).toContain('src/skills/sovrium-pages')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
