/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* Oracle: every (template, value) filled through the real passes and parsed by parse5. */

import { describe, expect, test } from 'bun:test'
import { parse } from 'parse5'
import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { releaseLiteralTokens } from '@/domain/models/app/pages/literal-token-service'
import { resolveUnexpandedReference } from '@/presentation/render/registry/component-resolution'
import { substituteCollectionInComponent } from './page-collection-prevnext'
import { substituteScopesInContent } from './record-substitution'
import { resolvePageRouteParams } from './route-param-props-resolver'
import { resolvePageSigning } from './signing-context-resolver'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

const M = 'ZQXM'

/** Author templates; `@@` is the placeholder position. */
const TEMPLATES: readonly string[] = [
  '<p>@@</p>',
  '<p title="@@">t</p>',
  "<p title='@@'>t</p>",
  '<p title=@@>t</p>',
  '<p title=@@ class=c>t</p>',
  '<p title = @@ >t</p>',
  '<p title="a" title="@@">t</p>',
  '<p title="@@" title="a">t</p>',
  '<p data-x>@@</p>',
  '<p hidden @@>t</p>',
  '<p @@="1">t</p>',
  '<p x@@=1>t</p>',
  '<@@>t</@@>',
  '<p@@>t</p>',
  '<p/@@>t</p>',
  '<p title="x"@@>t</p>',
  '<p =@@>t</p>',
  '<P TITLE="@@">t</P>',
  '<!-- @@ -->',
  '<!--@@-->',
  '<!-->@@',
  '<!--->@@',
  '<!---->@@',
  '<!-- a --!> @@',
  '<!-- <!-- @@ -->',
  '<!@@>',
  '<!x @@>',
  '<?x @@?>',
  '</ @@>',
  '</>@@',
  '<!DOCTYPE @@>',
  '<script>@@</script>',
  '<script>var a="@@"</script>',
  '<script>/*@@*/</script>',
  '<SCRIPT>@@</SCRIPT>',
  '<script>@@</script >',
  '<script>@@</script/>',
  '<script>a</script>@@',
  '<script type="text/x">@@</script>',
  '<script title=">">@@</script>',
  '<script><!--@@--></script>',
  '<script><!--<script>@@</script>--></script>',
  '<script><!--<script></script>@@</script>',
  '<script><!-- @@ <script>a</script> b</script>c',
  '<style>@@</style>',
  '<style>a{b:"@@"}</style>',
  '<style>a</style>@@',
  '<STYLE>@@</STYLE >',
  '<xmp>@@</xmp>',
  '<iframe>@@</iframe>',
  '<noembed>@@</noembed>',
  '<noframes>@@</noframes>',
  '<noscript>@@</noscript>',
  '<noscript><p title="@@">x</p></noscript>',
  '<noscript><style>@@</style></noscript>',
  '<noscript><p title="</noscript>@@">x</p></noscript>',
  '<textarea>@@</textarea>',
  '<textarea title="@@">x</textarea>',
  '<title>@@</title>',
  '<plaintext>@@',
  '<template>@@</template>',
  '<template><p title="@@">x</p></template>',
  '<template><script>@@</script></template>',
  '<table>@@<tr><td>x</td></tr></table>',
  '<table><tr><td>@@</td></tr></table>',
  '<table><tr title="@@"><td>x</td></tr></table>',
  '<select><option>@@</option></select>',
  '<select><style>@@</style></select>',
  '<select><script>@@</script></select>',
  '<select><textarea>@@</textarea></select>',
  '<svg>@@</svg>',
  '<svg><title>@@</title></svg>',
  '<svg><style>@@</style></svg>',
  '<svg><style><b>@@</b></style></svg>',
  '<svg><script>@@</script></svg>',
  '<svg><desc><style>@@</style></desc></svg>',
  '<svg><title><style>@@</style></title></svg>',
  '<svg><style><title>@@</title></style></svg>',
  '<svg><![CDATA[@@]]></svg>',
  '<svg><![CDATA[ a > @@ ]]></svg>',
  '<svg><![CDATA[ ]]>@@</svg>',
  '<![CDATA[@@]]>',
  '<svg><text x="@@">t</text></svg>',
  '<svg><set attributeName="href" to="@@"/></svg>',
  '<svg><animate attributeName="href" values="@@"/></svg>',
  '<svg><animate attributeName="x" from="@@" by="@@"/></svg>',
  '<svg><animateMotion path="M0" values="@@"/></svg>',
  '<svg><animateTransform attributeName="transform" to="@@"/></svg>',
  '<svg><SET attributeName="href" TO=@@ /></svg>',
  '<svg><a xlink:href="@@">t</a></svg>',
  '<svg><a href="@@">t</a></svg>',
  '<svg><foreignObject><p title="@@">x</p></foreignObject></svg>',
  '<svg><foreignObject><style>@@</style></foreignObject></svg>',
  '<svg></svg><style>@@</style>',
  '<svg><p>@@</p></svg>',
  '<math>@@</math>',
  '<math><mi>@@</mi></math>',
  '<math><mi><style>@@</style></mi></math>',
  '<math><style>@@</style></math>',
  '<math><annotation-xml encoding="text/html"><style>@@</style></annotation-xml></math>',
  '<math><mtext><textarea>@@</textarea></mtext></math>',
  '<div style="@@">t</div>',
  '<div style=@@>t</div>',
  "<div STYLE='@@'>t</div>",
  '<div onclick="@@">t</div>',
  '<div onclick=@@>t</div>',
  '<div ONMOUSEOVER="a(\'@@\')">t</div>',
  '<div title="x"onclick="@@">t</div>',
  '<div/onclick="@@">t</div>',
  '<iframe srcdoc="@@"></iframe>',
  '<iframe srcdoc=@@></iframe>',
  '<iframe SRCDOC="&lt;p&gt;@@"></iframe>',
  '<a href="@@">t</a>',
  '<a href=@@>t</a>',
  '<a href=@@ title=t>t</a>',
  "<a href='@@'>t</a>",
  '<a HREF="@@">t</a>',
  '<a href="/go/@@">t</a>',
  '<a href="https://example.com/@@">t</a>',
  '<a href=" @@">t</a>',
  '<a href="&#32;@@">t</a>',
  '<a href="&Tab;@@">t</a>',
  '<a title="a>b" href="@@">t</a>',
  '<a title="x"href="@@">t</a>',
  '<a/href="@@">t</a>',
  '<img src="@@">',
  '<img src=@@>',
  '<img srcset="@@ 1x, /a.png 2x">',
  '<img srcset="/a.png 1x, @@ 2x">',
  '<form action="@@"></form>',
  '<button formaction="@@">b</button>',
  '<object data="@@"></object>',
  '<link href="@@">',
  '<p>a\r\n@@\r\nb</p>',
  '<p\ttitle="@@"\n>t</p>',
  '<p title="a\0@@">t</p>',
  '<p>@@</p><p>@@</p>',
  '<p title="@@">@@</p>',
  '<p><@@</p>',
  '<p></@@</p>',
  '<p><@@x>t</p>',
  '<textarea><@@</textarea>',
  '<textarea></@@</textarea>',
  '<title></@@</title>',
  '<xmp><@@</xmp>',
  '<xmp></@@</xmp>',
  '<iframe></@@</iframe>',
  '<noscript></@@</noscript>',
  '<noembed></@@</noembed>',
  '<!-- a @@> b --><p>t</p>',
  '<!-- a @@-> b --><p>t</p>',
  '<!-- a --@@> b --><p>t</p>',
  '<!--@@>t<p>t</p>',
  '<!-@@><p>t</p>-->',
  '<!@@><p>t</p>-->',
  '<svg><![CDATA[ @@> ]]><p>t</p></svg>',
  '<svg><![CDATA[ ]@@> ]]><p>t</p></svg>',
  '<svg><!@@><p>t</p>]]></svg>',
  '<p title=@@ style=color:red>t</p>',
  '<div style=@@ class=c>t</div>',
  '<div onclick=@@ class=c>t</div>',
  '<a href=@@ class=c>t</a>',
  '<xmp><@@ <p>t</p></xmp>',
  '<xmp></@@ <p>t</p></xmp>',
  '<textarea></@@ <p>t</p></textarea>',
  '<title></@@ <p>t</p></title>',
  '<noscript></@@ <p>t</p></noscript>',
  '<iframe></@@ <p>t</p></iframe>',
  '<!-- a @@> <p>t</p> -->',
  '<!-- a @@-> <p>t</p> -->',
  '<!-- a -@@> <p>t</p> -->',
  '<!-- a --@@> <p>t</p> -->',
  '<!-- a @@ <p>t</p> -->',
  '<svg><![CDATA[ @@> <p>t</p> ]]></svg>',
  '<svg><![CDATA[ ]@@> <p>t</p> ]]></svg>',
  '<svg><![CDATA[ @@]> <p>t</p> ]]></svg>',
  '<p title="a"@@ class=c>t</p>',
  '<p title=a@@ class=c>t</p>',
  '<table><!-- a --@@> <tr><td>t</td></tr> --></table>',
  '<noscript><!-- a --@@> <p>t</p> --></noscript>',
  '<noscript><!--@@> <p>t</p> --></noscript>',
  '<svg><!-- a --@@> <a>t</a> --></svg>',
  '<p>&@@;</p>',
  '<p title="&@@;">t</p>',
  '<p title=@@@@ class=c>t</p>',
  '<a href=@@@@ class=c>t</a>',
  '<p title=@@/ class=c>t</p>',
  '<SvG><SeT To="@@"/></SvG>',
  '<svg><animate attributeName=href values=@@ /></svg>',
  '<math><mi><svg><style>@@</style></svg></mi></math>',
  '<svg><foreignObject><textarea>@@</textarea></foreignObject></svg>',
  '<p>@@<!--x--></p>',
  '<textarea><!-- @@ --></textarea>',
  '<xmp><!-- @@ --></xmp>',
  '<!-- <a href="@@"> -->',
  "<p title='@@' onclick=x>t</p>",
  '<object data=@@></object>',
  '<base href="@@">',
  '<form><input formaction=@@></form>',
  '<img srcset=@@>',
  '<a href="@@" href="@@">t</a>',
  '<svg></svg><plaintext>@@',
  '<p title="@@',
  '<!-- @@',
  '<script>@@',
  '<style>@@',
  '<textarea>@@',
  '<p @@',
  '<@@',
  '<svg><![CDATA[@@',
  '<template><style>@@</style><!-- --@@> <p>t</p> --></template>',
  '<select><option title=@@ class=c>t</option></select>',
  '<p title=@@\n class=c>t</p>',
]

/** Inert marker values with structural characters; never a working script. */
const SENTINELS: readonly string[] = [
  '',
  M,
  `${M}"${M}`,
  `${M}'${M}`,
  `${M}>${M}`,
  `${M}<${M}`,
  `${M}<p>${M}`,
  `${M}</p></div></title></textarea></style></script></xmp></noscript></iframe></svg></math>${M}`,
  `${M}&amp;${M}&${M}&lt;`,
  `${M} = ${M} / ${M}`,
  `${M}\\${M}\\"`,
  `${M}-->${M}--!>${M}`,
  `${M}]]>${M}`,
  `${M}\0${M}`,
  `${M}\r\n${M}\t${M}`,
  `${M}"'><!--<${M}`,
  `/${M}`,
  `https://example.com/${M}`,
  `${M.toLowerCase()}:${M}`,
  `//${M.toLowerCase()}.example`,
  `${M} x=${M} y`,
  `<!--${M}`,
  `<![CDATA[${M}`,
  '-',
  '--',
  '!',
  '!--',
  `-${M}`,
  `${M}-`,
  `${M}--`,
  `${M}--!`,
  `${M}]`,
  `${M}]]`,
  ']]',
  `[CDATA[${M}`,
  `/${M.toLowerCase()}`,
  'p',
  '/p',
  '/textarea',
  '/title',
  '/xmp',
  '/iframe',
  '/noscript',
  '/noembed',
  `?${M}`,
  'xmp',
  'textarea',
  'title',
  'noscript',
  'iframe',
  'noembed',
  '>',
  '<',
  '"',
  "'",
  '=',
  '/',
  '\\',
  '&',
  '&#',
  '&lt',
  '\0',
  `${M}\u000c${M}`,
  ']]>',
  '-->',
  '--!>',
]

type Fill = (template: string, value: string) => string

/** A signing page's render input whose listed record field `v` holds `value`. */
const signingInputFor = (value: string): Parameters<typeof resolvePageSigning>[1] =>
  ({
    app: { name: 'a', signatures: [{ name: 'f', surface: { page: 'sign' } }] },
    db: {
      readSigningPage: () => ({
        context: {
          request: { flow: 'f' },
          record: { v: value },
          statement: 's',
          signer: { displayName: 'n', status: 'pending' },
          document: { url: '/d.pdf', pages: 1 },
          verification: { required: [], verified: [] },
        },
      }),
    },
  }) as unknown as Parameters<typeof resolvePageSigning>[1]

const PATHS: Readonly<Record<string, { token: string; fill: Fill }>> = {
  param: {
    token: '$param.v',
    fill: (template, value) => {
      const page = {
        name: 'p',
        path: '/x/:v',
        components: [{ type: 'container', content: template }],
      } as unknown as Page
      const filled = resolvePageRouteParams(page, { v: value })
      return String((filled.components as unknown as { content: string }[])[0]?.content)
    },
  },
  record: {
    token: '$record.v',
    fill: (template, value) =>
      String(substituteScopesInContent(template, { record: { v: value } }).content),
  },
  collection: {
    token: '$collection.next.v',
    fill: (template, value) => {
      const component = { type: 'container', content: template } as unknown as Component
      const filled = substituteCollectionInComponent(component, {
        previous: undefined,
        next: { v: value },
      })
      return String((filled as unknown as { content: string } | undefined)?.content)
    },
  },
  signing: {
    token: '$signing.record.v',
    fill: (template, value) => {
      const page = {
        name: 'sign',
        path: '/sign',
        components: [{ type: 'container', content: template }],
      } as unknown as Page
      const filled = resolvePageSigning(page, signingInputFor(value))
      return String((filled.components as unknown as { content: string }[])[0]?.content)
    },
  },
  vars: {
    token: '$v',
    fill: (template, value) => {
      const components = [
        { name: 't', type: 'container', content: template },
      ] as unknown as Components
      const resolved = resolveUnexpandedReference('t', components, { v: value })
      return resolved.kind === 'drawn'
        ? String((resolved.component as unknown as { content: string }).content)
        : `MISSING:${resolved.kind}`
    },
  },
}

interface P5Node {
  readonly nodeName: string
  readonly tagName?: string
  readonly namespaceURI?: string
  readonly attrs?: readonly { name: string; value: string; prefix?: string }[]
  readonly childNodes?: readonly P5Node[]
  readonly content?: P5Node
  readonly value?: string
  readonly data?: string
}

const HOST_OPEN = '<!DOCTYPE html><html><head></head><body><div id="host">'
const HOST_CLOSE = '</div></body></html>'

const documentOf = (fragment: string, scripting: boolean): P5Node =>
  parse(`${HOST_OPEN}${fragment}${HOST_CLOSE}`, {
    scriptingEnabled: scripting,
  }) as unknown as P5Node

const kids = (node: P5Node): readonly P5Node[] => [
  ...(node.childNodes ?? []),
  ...(node.content !== undefined ? [node.content] : []),
]

const structureOf = (node: P5Node): string => {
  if (node.nodeName === '#text') return ''
  if (node.nodeName === '#comment') return '#c'
  const attrs = (node.attrs ?? []).map((a) => `${a.prefix ?? ''}:${a.name}`).join(',')
  const inner = kids(node).map(structureOf).join('')
  return `<${node.namespaceURI ?? ''}|${node.nodeName}[${attrs}]${inner}>`
}

const EMPTY_ATTRIBUTE = (element: string, name: string): boolean =>
  name === 'style' ||
  name.startsWith('on') ||
  name === 'srcdoc' ||
  (['set', 'animate', 'animatemotion', 'animatetransform'].includes(element.toLowerCase()) &&
    ['to', 'from', 'by', 'values'].includes(name))

const ADDRESS_ATTRIBUTES = new Set(['href', 'src', 'action', 'formaction', 'data'])

const has = (text: string | undefined): boolean =>
  text !== undefined && text.toUpperCase().includes(M)

/** Every violation of (b), (c), (d) in a parsed tree. */
const violationsOf = (node: P5Node, parent: string): readonly string[] => {
  if (node.nodeName === '#text') {
    return has(node.value) && ['script', 'style'].includes(parent.toLowerCase())
      ? [`text in <${parent}>`]
      : []
  }
  if (node.nodeName === '#comment') return []
  const element = node.nodeName
  const names = [element, ...(node.attrs ?? []).map((a) => a.name)].filter(has)
  const named = names.map((n) => `marker in name ${JSON.stringify(n)}`)
  const own = (node.attrs ?? []).flatMap((attribute) => {
    if (!has(attribute.value)) return []
    const name = attribute.name.toLowerCase()
    if (EMPTY_ATTRIBUTE(element, name)) return [`value of ${name} on <${element}>`]
    if (name === 'srcset') {
      const bad = attribute.value
        .split(',')
        .map((c) => c.trim().split(/\s+/)[0] ?? '')
        .filter((c) => has(c) && toSafeAssetUrl(c) === undefined)
      return bad.length > 0 ? [`srcset candidate ${JSON.stringify(bad)} on <${element}>`] : []
    }
    if (ADDRESS_ATTRIBUTES.has(name) && toSafeAssetUrl(attribute.value) === undefined) {
      return [`address ${name}=${JSON.stringify(attribute.value)} on <${element}>`]
    }
    return []
  })
  return [...named, ...own, ...kids(node).flatMap((child) => violationsOf(child, element))]
}

const hostOf = (doc: P5Node): P5Node => doc

interface Case {
  readonly path: string
  readonly template: string
  readonly value: string
}

const CASES: readonly Case[] = Object.keys(PATHS).flatMap((path) =>
  TEMPLATES.flatMap((template) => SENTINELS.map((value) => ({ path, template, value })))
)

const judge = ({ path, template, value }: Case): readonly string[] => {
  const { token, fill } = PATHS[path]!
  const authored = template.replaceAll('@@', token)
  const filled = releaseLiteralTokens(fill(authored, value))
  const empty = releaseLiteralTokens(fill(authored, M))
  return [true, false].flatMap((scripting) => {
    const got = hostOf(documentOf(filled, scripting))
    const want = hostOf(documentOf(empty, scripting))
    const structural =
      structureOf(got) === structureOf(want)
        ? []
        : [`structure differs (scripting ${scripting}): ${JSON.stringify(filled)}`]
    return [...structural, ...violationsOf(got, '').map((v) => `${v} (scripting ${scripting})`)]
  })
}

describe('markup fill oracle: filled once', () => {
  test('a value carrying a reference is not filled by a later pass', () => {
    const leaks = ['param'].flatMap((path) =>
      TEMPLATES.flatMap((template) => {
        const { token, fill } = PATHS[path]!
        const once = fill(template.replaceAll('@@', token), '$record.v')
        const twice = String(substituteScopesInContent(once, { record: { v: `${M}LEAK` } }).content)
        return releaseLiteralTokens(twice).includes(`${M}LEAK`) ? [`${path} ${template}`] : []
      })
    )
    expect(leaks).toEqual([])
  })
})

// One test per pass, so each stays well inside the default timeout when the
// whole unit suite loads the machine.
describe('markup fill oracle', () => {
  for (const path of Object.keys(PATHS)) {
    const cases = CASES.filter((c) => c.path === path)
    test(`${path}: ${cases.length} cases`, async () => {
      const failures = cases.flatMap((c) =>
        judge(c).map(
          (v) => `${c.path} ${JSON.stringify(c.template)} ${JSON.stringify(c.value)} -> ${v}`
        )
      )
      const out = process.env['ORACLE_OUT']
      if (out !== undefined) await Bun.write(`${out}.${path}`, [...new Set(failures)].join('\n'))
      expect(failures.length).toBe(0)
    })
  }
})
