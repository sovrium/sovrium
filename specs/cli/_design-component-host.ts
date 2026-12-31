/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, type Locator, type Page } from '@playwright/test'

/**
 * A stand-in for Claude Design's Play mode, for the prototype criteria of
 * `design-system-pages-export.spec.ts`.
 *
 * A Claude Design board loads `./support.js`, the canvas runtime, which the
 * canvas serves and the bundle does not carry. This double is written as that
 * file beside every board of an exported canvas, so a board opened from disk
 * in a browser behaves as it does in Play: it runs the board's
 * `class Component extends DCLogic`, renders the markup inside `<x-dc>` from
 * what `renderVals()` returns, and renders again on every `setState`.
 *
 * It implements the board format `scripts/baselines/design-system-adapters/
 * claude-design-canvas/0.2.47/sovrium-profile.md` names, and nothing more: `{{ path }}` holes (a dotted lookup, never an expression) in text and
 * attributes, a whole-value hole passing the raw value, `onClick` /
 * `onChange` / `onInput` / `onSubmit` / `onBlur` / `onKeyDown` bound to the
 * function a hole names, `<sc-if value>`, `<sc-for list as>` with `$index`,
 * and `<helmet>`. A link between boards is an ordinary relative `href`, so
 * the browser follows it to the next board, which loads its own copy. An
 * `<x-import>` is drawn as its children, since the double carries no design
 * system bundle; the mounted-component criteria read the board's markup
 * instead. An input the template does not bind keeps what was typed in it
 * across a render, as React keeps an uncontrolled input's value.
 */
const HOST_SCRIPT = String.raw`(() => {
  'use strict'
  let rerender = () => {}
  class DCLogic {
    constructor(props) {
      this.props = props || {}
      this.state = {}
    }
    setState(update) {
      const patch = typeof update === 'function' ? update(this.state, this.props) : update
      this.state = Object.assign({}, this.state, patch)
      rerender()
    }
    forceUpdate() {
      rerender()
    }
  }
  window.DCLogic = DCLogic

  const HOLE = /\{\{\s*([\w.$]+)\s*\}\}/g
  const WHOLE = /^\{\{\s*([\w.$]+)\s*\}\}$/
  // The parser lower-cases attribute names, so onClick arrives as onclick.
  const EVENTS = {
    onclick: 'click',
    oninput: 'input',
    onsubmit: 'submit',
    onblur: 'focusout',
    onfocus: 'focusin',
    onkeydown: 'keydown',
  }

  const lookup = (scope, path) => {
    if (path === 'true') return true
    if (path === 'false') return false
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path)
    return path.split('.').reduce((value, part) => (value == null ? undefined : value[part]), scope)
  }
  const text = (value) => (value == null ? '' : String(value))
  const fill = (source, scope) => source.replace(HOLE, (_match, path) => text(lookup(scope, path)))

  const setAttribute = (element, name, raw, scope) => {
    const whole = WHOLE.exec(raw)
    if (/^on[a-z]+$/.test(name)) {
      const handler = whole ? lookup(scope, whole[1]) : undefined
      if (typeof handler !== 'function') return
      const event =
        name === 'onchange'
          ? /^(INPUT|TEXTAREA)$/.test(element.tagName) && element.type !== 'checkbox'
            ? 'input'
            : 'change'
          : EVENTS[name] || name.slice(2)
      element.addEventListener(event, handler)
      return
    }
    const value = whole ? lookup(scope, whole[1]) : fill(raw, scope)
    const property = name === 'classname' ? 'class' : name === 'htmlfor' ? 'for' : name
    if (whole && (property === 'value' || property === 'checked')) {
      element[property] = property === 'checked' ? Boolean(value) : text(value)
      element.setAttribute('data-dc-bound', property)
      return
    }
    if (value === false || value == null) return
    element.setAttribute(property, value === true ? '' : text(value))
  }

  const render = (nodes, scope, path) =>
    nodes.flatMap((node, index) => {
      const at = path + '/' + index
      if (node.nodeType === Node.TEXT_NODE) return [document.createTextNode(fill(node.data, scope))]
      if (node.nodeType !== Node.ELEMENT_NODE) return []
      const tag = node.tagName.toLowerCase()
      const children = [...node.childNodes]
      if (tag === 'sc-if') {
        const whole = WHOLE.exec(node.getAttribute('value') || '')
        return whole && lookup(scope, whole[1]) ? render(children, scope, at) : []
      }
      if (tag === 'sc-for') {
        const whole = WHOLE.exec(node.getAttribute('list') || '')
        const list = whole ? lookup(scope, whole[1]) : undefined
        const name = node.getAttribute('as') || 'item'
        return Array.isArray(list)
          ? list.flatMap((item, $index) =>
              render(children, Object.assign({}, scope, { [name]: item, $index }), at + ':' + $index)
            )
          : []
      }
      if (tag === 'helmet' || tag === 'x-import') return render(children, scope, at)
      const element =
        node.namespaceURI === 'http://www.w3.org/2000/svg'
          ? document.createElementNS(node.namespaceURI, tag)
          : document.createElement(tag)
      for (const attribute of [...node.attributes]) {
        setAttribute(element, attribute.name, attribute.value, scope)
      }
      element.setAttribute('data-dc-path', at)
      element.append(...render(children, scope, at))
      return [element]
    })

  const start = () => {
    const host = document.querySelector('x-dc')
    const script = document.querySelector('script[data-dc-script]')
    if (host === null || script === null) return
    const declared = JSON.parse(script.getAttribute('data-props') || '{}')
    const props = {}
    for (const [key, spec] of Object.entries(declared)) {
      if (key === '$preview') props[key] = spec
      else if (spec && typeof spec === 'object' && 'default' in spec) props[key] = spec.default
    }
    const Component = new Function('DCLogic', script.textContent + '\nreturn Component')(DCLogic)
    const instance = new Component(props)
    const template = document.createElement('template')
    template.innerHTML = host.innerHTML
    const root = document.createElement('div')
    root.setAttribute('data-dc-root', '')
    host.replaceWith(root)
    rerender = () => {
      const typed = new Map(
        [...root.querySelectorAll('input, textarea, select')]
          .filter((field) => !field.hasAttribute('data-dc-bound'))
          .map((field) => [field.getAttribute('data-dc-path'), field.value])
      )
      const focused = document.activeElement && document.activeElement.getAttribute('data-dc-path')
      root.replaceChildren(...render([...template.content.childNodes], instance.renderVals(), ''))
      for (const [at, value] of typed) {
        const field = root.querySelector('[data-dc-path="' + at + '"]')
        if (field !== null && !field.hasAttribute('data-dc-bound')) field.value = value
      }
      if (focused) root.querySelector('[data-dc-path="' + focused + '"]')?.focus()
    }
    rerender()
    if (typeof instance.componentDidMount === 'function') instance.componentDidMount()
    document.documentElement.setAttribute('data-dc-ready', '')
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
})()
`

/** Every folder under a canvas holding a board, the canvas root included. */
async function boardFolders(canvasDir: string): Promise<readonly string[]> {
  const entries = await readdir(canvasDir, { recursive: true, withFileTypes: true })
  const folders = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.dc.html'))
    .map((entry) => join(entry.parentPath, entry.name))
    .map((board) => dirname(board))
  return [...new Set([canvasDir, ...folders])].toSorted()
}

/**
 * Write the Play double as `support.js` beside every board of an exported
 * canvas. Run it on a scratch copy only: the export itself never writes a
 * `support.js`, and a copy carrying one would not be the bundle under test.
 */
export async function installDesignComponentHost(canvasDir: string): Promise<void> {
  for (const folder of await boardFolders(canvasDir)) {
    await writeFile(join(folder, 'support.js'), HOST_SCRIPT, 'utf-8')
  }
}

/** Every request a page makes off the local disk, as the URLs it asked for. */
export function recordNetwork(page: Page): readonly string[] {
  const requested: string[] = []
  page.on('request', (request) => {
    if (!request.url().startsWith('file:')) requested.push(request.url())
  })
  return requested
}

/** Open a board in Play: load it from disk and wait until the double has rendered it. */
export async function playBoard(page: Page, boardPath: string): Promise<void> {
  await page.goto(`file://${boardPath}`)
  await expect(page.locator('html[data-dc-ready]')).toHaveCount(1)
}

/** The text of the message a field names as its description (`aria-describedby`), empty when none. */
export async function describedText(field: Locator): Promise<string> {
  return field.evaluate((element) =>
    (element.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
      .join(' ')
      .trim()
  )
}
