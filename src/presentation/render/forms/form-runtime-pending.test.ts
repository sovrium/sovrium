/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { beginPending } from '@/presentation/design/pending-state'
import { SPINNER_MARK } from '@/presentation/design/spinner-mark-markup'
import { FORM_RUNTIME_PENDING_SCRIPT } from './form-runtime-pending'

/**
 * Just enough DOM for `beginPending`: attributes, an ordered child list, and the
 * four mutators it calls. No DOM library ships with the unit runner, and the
 * behaviour under test is the bookkeeping, not layout.
 */
class FakeNode {
  parent: FakeElement | undefined
  constructor(
    readonly nodeType: number,
    public textContent: string,
    readonly nodeName = '#text'
  ) {}
  replaceWith(node: FakeNode): void {
    const parent = this.parent!
    parent.childNodes = parent.childNodes.map((child) => (child === this ? node : child))
    node.parent = parent
  }
}

type Insertable = FakeNode | string
const toNode = (node: Insertable): FakeNode =>
  typeof node === 'string' ? new FakeNode(3, node) : node

class FakeElement extends FakeNode {
  readonly attributes = new Map<string, string>()
  childNodes: FakeNode[] = []
  readonly ownerDocument = {
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  }
  constructor(readonly tagName: string) {
    super(1, '', tagName)
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }
  append(...nodes: Insertable[]): void {
    const added = nodes.map(toNode)
    added.forEach((node) => (node.parent = this))
    this.childNodes = [...this.childNodes, ...added]
  }
  prepend(...nodes: Insertable[]): void {
    const added = nodes.map(toNode)
    added.forEach((node) => (node.parent = this))
    this.childNodes = [...added, ...this.childNodes]
  }
  replaceChildren(...nodes: Insertable[]): void {
    this.childNodes = []
    this.append(...nodes)
  }
  /** The children as a short string: `[svg]` for the mark, text verbatim. */
  get shape(): string {
    return this.childNodes
      .map((node) => (node instanceof FakeElement ? `[${node.tagName}]` : node.textContent))
      .join('')
  }
}

type Begin = (control: unknown, options: unknown) => (() => void) | undefined

function button(...children: FakeNode[]): FakeElement {
  const control = new FakeElement('BUTTON')
  control.append(...children)
  return control
}

const text = (value: string) => new FakeNode(3, value)

function scenarios(begin: Begin, spinner: unknown): void {
  test('marks the control busy, swaps the label for the word, and restores it', () => {
    const control = button(text('Send'))
    const restore = begin(control, { label: 'Sending…', spinner })!
    expect(control.getAttribute('data-pending')).toBe('true')
    expect(control.getAttribute('aria-busy')).toBe('true')
    expect(control.getAttribute('aria-disabled')).toBe('true')
    expect(control.hasAttribute('disabled')).toBe(false)
    expect(control.shape).toBe('[svg] Sending…')
    const mark = control.childNodes[0] as FakeElement
    expect(mark.getAttribute('data-loading')).toBe('true')
    expect(mark.getAttribute('aria-hidden')).toBe('true')
    expect(mark.shape).toBe('[path]')
    restore()
    expect(control.shape).toBe('Send')
    expect(control.hasAttribute('data-pending')).toBe(false)
    expect(control.hasAttribute('aria-busy')).toBe(false)
    expect(control.hasAttribute('aria-disabled')).toBe(false)
  })

  test('ignores a second press while pending', () => {
    const control = button(text('Run'))
    expect(begin(control, { label: 'Running…', spinner })).toBeDefined()
    expect(begin(control, { label: 'Running…', spinner })).toBeUndefined()
  })

  test('replaces a leading icon with the spinner when the label stays', () => {
    const icon = new FakeElement('svg')
    const control = button(text('\n  '), icon, text('Run'))
    const restore = begin(control, { spinner })!
    expect(control.shape).toBe('\n  [svg]Run')
    expect(control.childNodes[1]).not.toBe(icon)
    restore()
    expect(control.childNodes[1]).toBe(icon)
  })

  test('stands the spinner before a label with no icon', () => {
    const control = button(text('Run'))
    begin(control, { spinner })
    expect(control.shape).toBe('[svg] Run')
  })

  test("gives back the author's own aria-disabled, and never touches native disabled", () => {
    const control = button(text('Send'))
    control.setAttribute('aria-disabled', 'false')
    control.setAttribute('disabled', '')
    begin(control, { label: 'Sending…', spinner })!()
    expect(control.getAttribute('aria-disabled')).toBe('false')
    expect(control.hasAttribute('disabled')).toBe(true)
  })

  test('a second restore does nothing', () => {
    const control = button(text('Send'))
    const restore = begin(control, { label: 'Sending…', spinner })!
    restore()
    control.setAttribute('aria-busy', 'false')
    restore()
    expect(control.getAttribute('aria-busy')).toBe('false')
  })

  test('gives an input submit the word as its value, and puts it back', () => {
    const control = new FakeElement('INPUT')
    control.setAttribute('value', 'Send')
    const restore = begin(control, { label: 'Sending…', spinner })!
    expect(control.getAttribute('value')).toBe('Sending…')
    expect(control.childNodes).toEqual([])
    restore()
    expect(control.getAttribute('value')).toBe('Send')
  })
}

/** Run the fragment the way the page runs it, inside a function scope. */
function instantiate(script: string): { begin: Begin; spinner: unknown } {
  return new Function(`${script}; return { begin: beginPending, spinner: SPINNER_MARK }`)() as {
    begin: Begin
    spinner: unknown
  }
}

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-form-runtime-pending-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** Build the fragment minified, as the release binary does, and read the string back. */
async function minifiedScript(): Promise<string> {
  const entry = join(scratch, 'entry.ts')
  writeFileSync(
    entry,
    `export { FORM_RUNTIME_PENDING_SCRIPT } from ${JSON.stringify(
      join(import.meta.dir, 'form-runtime-pending.ts')
    )}\n`
  )
  const built = await Bun.build({
    entrypoints: [entry],
    outdir: join(scratch, 'out'),
    minify: true,
    target: 'bun',
  })
  expect(built.success).toBe(true)
  const module = (await import(built.outputs[0]!.path)) as {
    readonly FORM_RUNTIME_PENDING_SCRIPT: string
  }
  return module.FORM_RUNTIME_PENDING_SCRIPT
}

describe('beginPending, from source', () => {
  scenarios(beginPending as unknown as Begin, SPINNER_MARK)
})

describe('FORM_RUNTIME_PENDING_SCRIPT, from source', () => {
  const { begin, spinner } = instantiate(FORM_RUNTIME_PENDING_SCRIPT)
  scenarios(begin, spinner)
})

describe('FORM_RUNTIME_PENDING_SCRIPT, once minified', async () => {
  const { begin, spinner } = instantiate(await minifiedScript())
  scenarios(begin, spinner)
})
