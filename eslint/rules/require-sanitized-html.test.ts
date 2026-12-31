/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './require-sanitized-html'

/** Fixtures are `.tsx` with JSX on: most sinks are JSX attributes in islands. */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'require-sanitized-html': rule } } },
    rules: { 'sovrium/require-sanitized-html': 'error' },
    languageOptions: {
      parser,
      ecmaVersion: 2022 as const,
      sourceType: 'module' as const,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
] as unknown as Linter.Config[]

const idsOf = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/presentation/islands/probe.tsx')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('reports unproven markup', () => {
  test.each([
    ['a prop', `const A = ({ html }) => <div dangerouslySetInnerHTML={{ __html: html }} />`],
    [
      'an interpolated template',
      'const A = ({ x }) => <div dangerouslySetInnerHTML={{ __html: `<b>${x}</b>` }} />',
    ],
    [
      'a call to another function',
      `const A = ({ x }) => <div dangerouslySetInnerHTML={{ __html: render(x) }} />`,
    ],
    ['an opaque container', `const A = ({ p }) => <div dangerouslySetInnerHTML={p} />`],
    ['a createElement props object', `h('span', { dangerouslySetInnerHTML: { __html: svg } })`],
    [
      'a let bound to the sanitizer',
      `let s = sanitizeRichTextHTML(x); const A = () => <i dangerouslySetInnerHTML={{ __html: s }} />`,
    ],
  ])('%s', (_label, source) => {
    expect(idsOf(source)).toEqual(['unsanitizedHtml'])
  })
})

describe('SILENT', () => {
  test.each([
    ['a literal', `const A = () => <div dangerouslySetInnerHTML={{ __html: '<br/>' }} />`],
    [
      'the sanitizer inline',
      `const A = ({ x }) => <div dangerouslySetInnerHTML={{ __html: sanitizeRichTextHTML(x) }} />`,
    ],
    [
      'the JSON serializer inline',
      `const A = ({ x }) => <script dangerouslySetInnerHTML={{ __html: serializeJsonForScript(x) }} />`,
    ],
    [
      'a same-file const bound to the sanitizer',
      `const A = ({ x }) => { const safe = sanitizeRichTextHTML(x); return <div dangerouslySetInnerHTML={{ __html: safe }} /> }`,
    ],
    ['an unrelated attribute', `const A = ({ x }) => <div title={x} />`],
  ])('%s', (_label, source) => {
    expect(idsOf(source)).toEqual([])
  })
})

describe('the markup components (option `recognizeMarkupComponents`)', () => {
  const withComponents = [
    {
      ...(config[0] as Record<string, unknown>),
      rules: { 'sovrium/require-sanitized-html': ['error', { recognizeMarkupComponents: true }] },
    },
  ] as unknown as Linter.Config[]

  const idsWith = (source: string, filePath = 'src/presentation/render/probe.tsx') => {
    const messages = linter.verify(source, withComponents, filePath)
    const fatal = messages.filter((m) => m.fatal)
    if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
    return messages.map((m) => m.messageId ?? '?')
  }

  const IMPORTS = [
    "import { renderToStaticMarkup } from 'react-dom/server'",
    "import { StaticMarkup } from '@/presentation/design/static-markup'",
    "import { InlineScript } from '@/presentation/design/inline-script'",
    "import { RUNTIME_SCRIPT } from './runtime-script'",
  ].join('\n')

  test.each([
    ['a static render inline', 'const A = (x) => <StaticMarkup html={renderToStaticMarkup(x)} />'],
    [
      'a static render through a same-file const',
      'const A = (x) => { const markup = renderToStaticMarkup(x); return <StaticMarkup html={markup} /> }',
    ],
    [
      'an imported SCREAMING_CASE constant',
      'const A = () => <InlineScript source={RUNTIME_SCRIPT} />',
    ],
    ['a literal script', "const A = () => <InlineScript source={'window.x = 1'} />"],
  ])('SILENT: %s', (_label, body) => {
    expect(idsWith(`${IMPORTS}\n${body}`)).toEqual([])
  })

  test.each([
    ['a prop into StaticMarkup', 'const A = ({ html }) => <StaticMarkup html={html} />'],
    ['a missing html prop', 'const A = () => <StaticMarkup />'],
    ['a local render function', 'const A = (x) => <StaticMarkup html={render(x)} />'],
    [
      'a lower-case import into InlineScript',
      "import { script } from './s'\nconst A = () => <InlineScript source={script} />",
    ],
  ])('REPORTS: %s', (_label, body) => {
    expect(idsWith(`${IMPORTS}\n${body}`)).toEqual(['unprovenMarkupProp'])
  })

  test('a renderToStaticMarkup NOT from react-dom/server proves nothing', () => {
    const source = [
      "import { renderToStaticMarkup } from './fake'",
      "import { StaticMarkup } from '@/presentation/design/static-markup'",
      'const A = (x) => <StaticMarkup html={renderToStaticMarkup(x)} />',
    ].join('\n')
    expect(idsWith(source)).toEqual(['unprovenMarkupProp'])
  })

  test('a local component that merely shares the name is not recognised', () => {
    const source =
      'const StaticMarkup = (p) => null\nconst A = ({ h }) => <StaticMarkup html={h} />'
    expect(idsWith(source)).toEqual([])
  })

  test('inside its own file, the component may place its prop', () => {
    const source =
      'export const StaticMarkup = ({ html }) => <div dangerouslySetInnerHTML={{ __html: html }} />'
    expect(idsWith(source, 'src/presentation/design/static-markup.tsx')).toEqual([])
    // ...and the same body anywhere else is still the unsanitized sink.
    expect(idsWith(source, 'src/presentation/design/other.tsx')).toEqual(['unsanitizedHtml'])
  })

  test('OFF by default: the enforced rule behaves exactly as before', () => {
    const source =
      'export const StaticMarkup = ({ html }) => <div dangerouslySetInnerHTML={{ __html: html }} />'
    const messages = linter.verify(source, config, 'src/presentation/design/static-markup.tsx')
    expect(messages.map((m) => m.messageId)).toEqual(['unsanitizedHtml'])
  })
})
