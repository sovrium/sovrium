/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which rules and skills have a tool-neutral copy, and what differs in it.
 *
 * Every `.claude/rules/*.md` and every `.claude/skills/<name>/` is in exactly one
 * of the two lists of its family, or the generation throws: a new one is
 * published or withheld on purpose, with a reason, never by being forgotten.
 */

import type { Edit } from './transform'

export interface Publication {
  /** The rule's or the skill's name, which is also the copy's file name. */
  readonly name: string
  /** One line for the index: when to open it. */
  readonly when: string
  /** Blocks left out, each named by the start of its first line. All are the maintainer's. */
  readonly drop?: readonly string[]
  /** Rewordings of a Claude Code action or of a maintainer-only clause. */
  readonly edits?: readonly Edit[]
}

export const RULES: readonly Publication[] = [
  {
    name: 'layout',
    when: 'Where a new, moved or renamed file goes, in `src/` and `scripts/`.',
    edits: [
      [
        'read a section before changing its area. A lane in a\nsibling worktree does not receive this file; its brief must name it.',
        'read a section before changing its area.',
      ],
    ],
  },
  {
    name: 'data-loading',
    when: 'How a page, an island or a route reads and writes data; what the engine decides alone.',
    edits: [
      [' A sibling-worktree lane does not receive this file; its brief must name it.', ''],
      [
        '`perf:check` holds the machine lock (`--wait`), is never in `quality`.',
        '`perf:check` takes `--wait`, is never in `quality`.',
      ],
    ],
  },
  {
    name: 'server-capacity',
    when: 'Admission, cancellation, shared reads and the shape of SQL on the server.',
  },
  {
    name: 'e2e-scope',
    when: 'Which E2E tests to run, and which commands are never run.',
    drop: ['| End of a programme of lanes |', '| Release preflight, once per cut |'],
    edits: [
      ['a solo agent or router, once', 'a solo agent; the maintainer, once'],
      ["**Never, outside the release-manager's preflight:**", '**Never:**'],
      ['the last two to all but `release-manager`.', 'the last two.'],
    ],
  },
  {
    name: 'e2e-snapshots',
    when: 'Pixel and ARIA snapshot baselines: where, and never on macOS.',
    edits: [
      [
        'minting and accepting is the\nuser-invoked `regenerating-snapshots` skill.',
        "minting and accepting is the\nmaintainer's.",
      ],
    ],
  },
  {
    name: 'app-preview',
    when: 'Boot the operator console and sign in before writing a spec on it.',
    edits: [
      ['sign in at `/login` with the', 'sign in at `localhost:5005/login` with the'],
      [
        'the **Playwright MCP**\n(`mcp__playwright__browser_*`)',
        'the **Playwright MCP**\n(its `browser_*` tools)',
      ],
    ],
  },
  {
    name: 'quality-gates',
    when: 'What to do when a gate is red, and what a new gate must bring.',
    drop: ['- **One heavy run at a time, machine-wide**'],
    edits: [[' This stub stays at this path so the references that\ncite it keep resolving.', '']],
  },
  {
    name: 'parallel-gates',
    when: 'The gate of a contribution, and how to wait for a command.',
    drop: [
      '- No marker means solo mode:',
      '## Routers',
      '- A task, plan or programme of lanes reaches',
      '- Only exceptions:',
      '`bun run quality`, `bun test:e2e:domain`, the full suite',
    ],
    edits: [
      ['# Parallel lanes share the heavy gates', '# The gate of a contribution'],
      [
        'Code first, gate once at the end; the router alone runs the heavy gates, once, on an integration\nbranch.',
        'Code first, gate once at the end. A contribution is a lane: it runs the cheap checks, and the\nmaintainer runs the heavy gates, once, on an integration branch.',
      ],
      [
        '- **Lane mode** is the literal line `GATE MODE: lane` in the brief. **While coding**, run only what\n  you are working on:',
        '- **While coding**, run only what you are working on:',
      ],
      [
        ' in the background (at most two\n  machine-wide; it queues and starts by itself: start no other), plus,',
        ' in the background, and start no\n  other; plus,',
      ],
      ['- The report ends with', '- The report, here the pull request, ends with'],
      ['## Merge once', '## Your branch and `main`'],
      [
        "- Mid-run, a lane merges into the programme's integration branch, or stays on its own branch.\n  Merge",
        '- Merge',
      ],
      ['## One lock, and how to wait', '## How to wait'],
    ],
  },
]

export const WITHHELD_RULES: Readonly<Record<string, string>> = {
  issues:
    "how the maintainer's agents file and pick up issues; a contributor's half is `CONTRIBUTING.md`, on issues and questions",
}

export const PLAYBOOKS: readonly Publication[] = [
  {
    name: 'contribute',
    when: 'You start a change on this repository, from an issue or an idea.',
    edits: [
      ['with the one issue number of `$ARGUMENTS`', 'with the one issue number you were given'],
      [
        '3. Enter it: the `EnterWorktree` tool with that `path` (Claude Code asks the person first). Without\n   that tool, use the full worktree path in every command.',
        '3. Open it in your tool, or use the full worktree path in every command.',
      ],
      [
        'Enter plan mode with the `EnterPlanMode` tool. If you do not have it, ask the person to press\nShift+Tab until plan mode shows. Read',
        "Enter your tool's plan mode. If it has none, change no file until the person has approved the plan. Read",
      ],
      [
        'Rungs 3 and 4 need `/code-review`, and `/security-review` when `src/`\n   changed.',
        'Rungs 3 and 4 need a code review (`/code-review` in Claude Code), and a security review\n   (`/security-review` in Claude Code) when `src/`\n   changed.',
      ],
      [
        '3. Tell the person to type `/open-pr`. Never push',
        '3. Tell the person that `/open-pr` comes next, when they ask for it. Never push',
      ],
    ],
  },
  {
    name: 'open-pr',
    when: 'The change is done and committed, and becomes a pull request.',
    edits: [
      ['`$ARGUMENTS` when given', 'the one you were given'],
      [
        'Rungs 3 and 4 need `/code-review`, and `/security-review` when `src/` changed.',
        'Rungs 3 and 4 need a code review (`/code-review` in Claude Code), and a security review\n(`/security-review` in Claude Code) when `src/` changed.',
      ],
      ['commit, and type `/open-pr` again.', 'commit, and follow this playbook again.'],
    ],
  },
  {
    name: 'reviewing-outside-pull-requests',
    when: 'You review a pull request that comes from a fork.',
  },
  {
    name: 'worktree',
    when: 'Before your first write: work in your own folder and branch.',
    drop: ['  - **Maintainer**: leave the branch'],
    edits: [
      ["What follows depends on the clone's\n  role, which `bun run doctor` prints:", 'Then:'],
      [
        '**Contributor**: the person types `/open-pr`, which pushes',
        '**Contributor**: `/open-pr`, when the person asks for it, pushes',
      ],
      ['only when the maintainer or router abandoned the work', 'only when the work is abandoned'],
    ],
  },
  {
    name: 'classifying-a-commit',
    when: 'Before a commit whose type, scope or split is not obvious.',
  },
  {
    name: 'writing-e2e-specs',
    when: 'You write or extend an E2E test under `specs/`: a new criterion, or a pinned defect.',
    edits: [
      [' (single file: outside the machine lock).', '.'],
      [
        'Then `regression-test-generator <file> --check`.',
        'Then the `--check` mode of `regression-test-generator` on the file.',
      ],
    ],
  },
  {
    name: 'regression-test-generator',
    when: "A spec file's one `@regression` test is missing or out of date.",
    edits: [
      [
        'at the end of\n  the change; `--wait` queues it on the machine-wide lock.',
        'at the end of\n  the change.',
      ],
    ],
  },
  {
    name: 'diagnosing-e2e-failures',
    when: 'An E2E test is red or flaky, before you change anything.',
    edits: [
      [
        'Target: `$ARGUMENTS` (a spec file under `specs/`, and optionally one test id or title). When this\nskill was preloaded into an agent rather than invoked, that placeholder is empty: the target is the\nspec file and test id your brief or the failing run names.',
        'Target: a spec file under `specs/`, and optionally one test id or title: the one your brief or the\nfailing run names.',
      ],
      [' (it takes the machine-wide lock; `--wait` queues)', ''],
    ],
  },
  { name: 'fixing-progress-warnings', when: '`bun run progress --strict` fails.' },
  {
    name: 'auditing-src-refactors',
    when: 'You refactor or audit code under `src/` whose tests are green.',
    edits: [
      [
        '`$ARGUMENTS` narrows the audit; when the skill was preloaded into the agent rather than invoked,\nread the scope from your brief instead.',
        'The scope in your brief narrows the audit.',
      ],
    ],
  },
  {
    name: 'adding-a-drift-check',
    when: 'You add a check of the repository under `scripts/drift/`.',
  },
  {
    name: 'writing-sovrium-docs',
    when: 'You write a page of the manual or the description of a schema option.',
    edits: [
      ['"`/clients` shows one row per client"', '"the clients page shows one row per client"'],
    ],
  },
  {
    name: 'app-preview',
    when: 'You boot the console or a template to look at it in a browser.',
    edits: [
      ['Sign in at `/login` before', 'Sign in on the login page before'],
      [
        'it is path-scoped, so a session working in a\nsibling worktree never receives it: Read it by path in your own worktree before the first boot.',
        'read it before the first boot.',
      ],
      [
        '- Load the Playwright MCP tools in ONE `ToolSearch` call (`select:` the navigate, snapshot, click,\n  type, take_screenshot and resize tools, plus console_messages, fill_form or wait_for when\n  needed). Use',
        '- The Playwright MCP tools: navigate, snapshot, click, type, take_screenshot and resize, plus\n  console_messages, fill_form or wait_for when needed. Use',
      ],
    ],
  },
  {
    name: 'building-template-apps',
    when: 'You build, polish or check a demo template.',
    edits: [
      [
        '- Chrome (`mcp__claude-in-chrome__*`, loaded with one `ToolSearch`) reads',
        '- A browser your tool drives reads',
      ],
    ],
  },
  {
    name: 'framework-docs',
    when: 'An API question about Bun, Effect, Hono, Better Auth, Drizzle, React or TanStack.',
    drop: ['**Usage**: `WebFetch('],
  },
]

export const WITHHELD_SKILLS: Readonly<Record<string, string>> = {
  'adding-a-tool-template': "runs the maintainer's parallel lanes",
  'briefing-a-lane': "runs the maintainer's parallel lanes",
  docs: 'prints the documentation index, `.claude/docs-index.md`, which you can open',
  'filing-an-issue': "files with the maintainer's rights; use the GitHub issue forms",
  impeccable: 'a vendored design tool with its own installers for other agents',
  'integrate-lanes': "merges the maintainer's parallel lanes",
  'processing-video-reviews': 'needs a recorded review, a folder the repository does not hold',
  'reading-ci-logs': 'the Checks tab of your pull request shows the same runs and logs',
  'recovering-a-release': 'the release process',
  'regenerating-snapshots': 'needs a push to the repository itself',
  'reviewing-agent-configs': "about Claude Code's own agent files",
  'shadcn-design': 'pointers to ui.shadcn.com for the design agent',
  'updating-dependencies': "a dependency bump is the maintainer's",
}
