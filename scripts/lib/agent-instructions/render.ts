/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every generated copy of this repository's agent instructions, as text.
 *
 * Three families, one hand-edited source each:
 *   - `AGENTS.md` is written by hand; `GEMINI.md`, `.github/copilot-instructions.md`
 *     and `.cursor/rules/agents.mdc` only point at it;
 *   - `.claude/rules/*.md` is written by hand, because Claude Code loads a rule by
 *     its `paths:` from there and nowhere else; `docs/contributing/rules/` is a copy;
 *   - `.claude/skills/<name>/SKILL.md` is written by hand, because that is the text
 *     a session receives when it invokes the skill; `docs/contributing/playbooks/`
 *     is a copy.
 *
 * Read by `scripts/build/generate-agent-instructions.ts`, which writes the files,
 * and by `scripts/drift/check-agent-instructions-drift.ts`, which compares them.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { PLAYBOOKS, RULES, WITHHELD_RULES, WITHHELD_SKILLS, type Publication } from './manifest'
import {
  InstructionSourceError,
  applyEdits,
  dropBlock,
  linkSkills,
  neutralWording,
  outsideFences,
  rebaseLinks,
  residueIn,
  splitSource,
  type PublishedPath,
  type SkillName,
} from './transform'

export const FIX_COMMAND = 'bun run build:agent-instructions'
export const RULES_DIR = 'docs/contributing/rules'
export const PLAYBOOKS_DIR = 'docs/contributing/playbooks'
export const POINTERS = [
  'GEMINI.md',
  '.github/copilot-instructions.md',
  '.cursor/rules/agents.mdc',
] as const
const GUARDS_PAGE = 'docs/contributing/guards.md'

/** The folders whose every file is generated: a file in one that no source gives is an orphan. */
export const GENERATED_DIRS = [RULES_DIR, PLAYBOOKS_DIR] as const

const ruleSource = (name: string): string => `.claude/rules/${name}.md`
const skillSource = (name: string): string => `.claude/skills/${name}/SKILL.md`
const ruleTarget = (name: string): string => `${RULES_DIR}/${name}.md`
const playbookTarget = (name: string): string => `${PLAYBOOKS_DIR}/${name}.md`

const published: PublishedPath = (path) => {
  const rule = RULES.find((entry) => ruleSource(entry.name) === path)
  if (rule !== undefined) return ruleTarget(rule.name)
  const playbook = PLAYBOOKS.find((entry) => skillSource(entry.name) === path)
  return playbook === undefined ? undefined : playbookTarget(playbook.name)
}

/** Every source is published or withheld, once, and every name of the manifest exists. */
export const manifestProblems = (
  family: string,
  onDisk: readonly string[],
  entries: readonly Publication[],
  withheld: Readonly<Record<string, string>>
): readonly string[] => {
  const names = [...entries.map((entry) => entry.name), ...Object.keys(withheld)]
  return [
    ...onDisk
      .filter((name) => !names.includes(name))
      .map(
        (name) =>
          `${family} ${name}: publish it or withhold it with a reason in scripts/lib/agent-instructions/manifest.ts.`
      ),
    ...names
      .filter((name) => !onDisk.includes(name))
      .map((name) => `${family} ${name}: in the manifest, but no such source exists.`),
    ...names
      .filter((name, index) => names.indexOf(name) !== index)
      .map((name) => `${family} ${name}: listed more than once in the manifest.`),
  ]
}

const listRules = (root: string): readonly string[] =>
  readdirSync(join(root, '.claude/rules'))
    .filter((file) => file.endsWith('.md'))
    .map((file) => file.replace(/\.md$/, ''))
    .toSorted()

const listSkills = (root: string): readonly string[] =>
  readdirSync(join(root, '.claude/skills'))
    .filter((name) => existsSync(join(root, skillSource(name))))
    .toSorted()

const relativeTo = (target: string, path: string): string =>
  posix.relative(posix.dirname(target), path)

const generatedNote = (target: string, source: string): string =>
  `> Generated from [\`${source}\`](${relativeTo(target, source)}) by \`${FIX_COMMAND}\`. Do not edit ` +
  'this copy: change the source, then run that command.'

/** How to read the few words that mean something only in Claude Code. Printed only where they occur. */
const readingNotes = (target: string, body: string): readonly string[] => [
  ...(/(?<!\/)\bhooks?\b(?!\/)|\bguards?\b/.test(body)
    ? [
        `> A hook runs in Claude Code only: [guards](${relativeTo(target, GUARDS_PAGE)}) gives the command that checks the same thing.`,
      ]
    : []),
  ...(/\bagents?\b|`(?:product|spec|codebase|repo|agent)-[a-z-]+`/.test(body)
    ? [
        `> An agent named here is a role: its prompt is \`.claude/agents/<name>.md\`. Without subagents, play one role at a time.`,
      ]
    : []),
  ...(/GATE MODE|\blane mode\b|\blanes? too\b|\bsolo\b|\blane:/i.test(body)
    ? ['> A contribution works in lane mode, brief or no brief: its gate is `bun run gates:lane`.']
    : []),
]

const pathsOf = (data: Readonly<Record<string, unknown>>): readonly string[] => {
  const { paths } = data
  return Array.isArray(paths)
    ? paths.filter((path): path is string => typeof path === 'string')
    : []
}

const cleanBody = (
  source: string,
  target: string,
  text: string,
  entry: Publication,
  skills: readonly SkillName[]
): string => {
  const edited = applyEdits(source, text, entry.edits ?? [])
  const kept = (entry.drop ?? []).reduce((body, prefix) => dropBlock(source, body, prefix), edited)
  return outsideFences(kept, (prose) =>
    linkSkills(rebaseLinks(neutralWording(prose), source, target, published), target, skills)
  ).replace(/`\.claude\/rules\/([a-z-]+)\.md`/g, (all, name: string) => {
    const copy = published(ruleSource(name))
    return copy === undefined ? all : `\`${copy}\``
  })
}

const assembled = (target: string, title: string, notes: readonly string[], body: string): string =>
  `# ${title}\n\n${notes.join('\n>\n')}\n\n${body.trim()}\n`

const H1 = /^# (.+)\n/m

const refuseResidue = (source: string, text: string): string => {
  const residue = residueIn(text)
  if (residue.length === 0) return text
  throw new InstructionSourceError(
    [
      `${source}: its copy still holds wording only Claude Code or the maintainer can follow.`,
      ...residue.map((line) => `  ${line}`),
      'Add an edit or a drop to scripts/lib/agent-instructions/manifest.ts.',
    ].join('\n')
  )
}

export const renderRule = (
  entry: Publication,
  text: string,
  skills: readonly SkillName[]
): string => {
  const source = ruleSource(entry.name)
  const target = ruleTarget(entry.name)
  const { data, body } = splitSource(source, text)
  const paths = pathsOf(data)
  const clean = cleanBody(source, target, body, entry, skills)
  const title = H1.exec(clean)?.[1] ?? entry.when
  return refuseResidue(
    source,
    assembled(
      target,
      title.replace(/ \((?:standing rule|stub)(?:, core)?\)$/, ''),
      [
        generatedNote(target, source),
        paths.length === 0
          ? '> **Applies** to every task.'
          : `> **Applies** when you touch ${paths.map((path) => `\`${path}\``).join(', ')}.`,
        ...readingNotes(target, clean),
      ],
      clean.replace(H1, '')
    )
  )
}

export const renderPlaybook = (
  entry: Publication,
  text: string,
  skills: readonly SkillName[]
): string => {
  const source = skillSource(entry.name)
  const target = playbookTarget(entry.name)
  const { body } = splitSource(source, text)
  const clean = cleanBody(source, target, body, entry, skills)
  const title = H1.exec(clean)?.[1]
  if (title === undefined) throw new InstructionSourceError(`${source}: no level-1 heading.`)
  return refuseResidue(
    source,
    assembled(
      target,
      title,
      [generatedNote(target, source), `> **When**: ${entry.when}`, ...readingNotes(target, clean)],
      clean.replace(H1, '')
    )
  )
}

const indexRow = (entry: Publication): string =>
  `| [${entry.name}](${entry.name}.md) | ${entry.when} |`

const HAND_NOTE =
  `> Generated by \`${FIX_COMMAND}\`. Do not edit: the list is ` +
  '`scripts/lib/agent-instructions/manifest.ts`.'

const withheldList = (
  withheld: Readonly<Record<string, string>>,
  source: (name: string) => string,
  target: string
): readonly string[] =>
  Object.entries(withheld).map(
    ([name, reason]) => `- [\`${name}\`](${relativeTo(target, source(name))}): ${reason}.`
  )

const rulesIndex = (root: string): string => {
  const target = `${RULES_DIR}/README.md`
  const rows = RULES.map((entry) => {
    const { data } = splitSource(
      ruleSource(entry.name),
      readFileSync(join(root, ruleSource(entry.name)), 'utf8')
    )
    const paths = pathsOf(data)
    const scope = paths.length === 0 ? '**every task**' : paths.map((p) => `\`${p}\``).join(' ')
    return `| [${entry.name}](${entry.name}.md) | ${entry.when} | ${scope} |`
  })
  return `${[
    '# Rules',
    '',
    HAND_NOTE,
    '',
    'The binding rules of one area each. `AGENTS.md` holds what binds everywhere; read a rule here',
    'before you change a file it covers. Claude Code loads them by path from `.claude/rules/`; in',
    'another tool, open the ones that match.',
    '',
    '| Rule | What it holds | Read it before you touch |',
    '| --- | --- | --- |',
    ...rows,
    '',
    "Withheld, because only the maintainer's agents act on it:",
    '',
    ...withheldList(WITHHELD_RULES, ruleSource, target),
  ].join('\n')}\n`
}

const playbooksIndex = (): string => {
  const target = `${PLAYBOOKS_DIR}/README.md`
  return `${[
    '# Playbooks',
    '',
    HAND_NOTE,
    '',
    'The procedures of this repository, step by step, for any AI coding agent and for a person. In',
    'Claude Code each one is a skill of the same name. Start a contribution with',
    '[contribute](contribute.md) and end it with [open-pr](open-pr.md).',
    '',
    '| Playbook | When |',
    '| --- | --- |',
    ...PLAYBOOKS.map(indexRow),
    '',
    'These skills have no playbook. The files are readable, but they serve another job than a',
    'contribution:',
    '',
    ...withheldList(WITHHELD_SKILLS, skillSource, target),
  ].join('\n')}\n`
}

const POINTER_BODY = [
  'Read `AGENTS.md` at the root of this repository before anything else, and follow it. It holds every',
  'instruction for an AI coding agent working here: how to work, the stack, the commands, the coding',
  'standards and the standing rules.',
  '',
  '- Procedures, step by step: `docs/contributing/playbooks/` (start with `contribute.md`).',
  '- Rules by area: `docs/contributing/rules/` (its `README.md` says which one covers which files).',
  '- The gate before a pull request: `bun run gates:lane`.',
]
const POINTER_NOTE = `Generated from \`AGENTS.md\` by \`${FIX_COMMAND}\`. Do not edit: write in \`AGENTS.md\`.`

/** `GEMINI.md` imports the file, which Gemini CLI supports; the other two can only say where it is. */
const pointers = (): readonly (readonly [string, string])[] => [
  ['GEMINI.md', `# Sovrium\n\n> ${POINTER_NOTE}\n\n@./AGENTS.md\n\n${POINTER_BODY.join('\n')}\n`],
  [
    '.github/copilot-instructions.md',
    `# Sovrium\n\n> ${POINTER_NOTE}\n\n${POINTER_BODY.join('\n')}\n`,
  ],
  [
    '.cursor/rules/agents.mdc',
    `---\ndescription: Where the instructions of this repository are\nalwaysApply: true\n---\n\n> ${POINTER_NOTE}\n\n${POINTER_BODY.join('\n')}\n`,
  ],
]

/** Every generated file, by repository path. Throws rather than render from a broken source. */
export const renderAgentInstructions = (root: string): ReadonlyMap<string, string> => {
  const skillsOnDisk = listSkills(root)
  const problems = [
    ...manifestProblems('rule', listRules(root), RULES, WITHHELD_RULES),
    ...manifestProblems('skill', skillsOnDisk, PLAYBOOKS, WITHHELD_SKILLS),
  ]
  if (problems.length > 0) throw new InstructionSourceError(problems.join('\n'))
  const names = skillsOnDisk.map((name): SkillName => {
    const copy = published(skillSource(name))
    return { name, path: copy ?? skillSource(name), published: copy !== undefined }
  })
  const read = (path: string): string => readFileSync(join(root, path), 'utf8')
  return new Map([
    ...pointers(),
    [`${RULES_DIR}/README.md`, rulesIndex(root)] as const,
    ...RULES.map(
      (entry) =>
        [ruleTarget(entry.name), renderRule(entry, read(ruleSource(entry.name)), names)] as const
    ),
    [`${PLAYBOOKS_DIR}/README.md`, playbooksIndex()] as const,
    ...PLAYBOOKS.map(
      (entry) =>
        [
          playbookTarget(entry.name),
          renderPlaybook(entry, read(skillSource(entry.name)), names),
        ] as const
    ),
  ])
}
