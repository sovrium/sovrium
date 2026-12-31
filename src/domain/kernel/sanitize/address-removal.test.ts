/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { jsonTextWithoutAddress, withoutAddress } from './address-removal'

const without = (value: unknown) => withoutAddress(value, 'ann@x.example')
const cleaned = (text: string) => jsonTextWithoutAddress(text, 'ann@x.example')

/** A JSON list within a list, 50,000 deep, around `held`. */
const deep = (held: string) => '['.repeat(50_000) + held + ']'.repeat(50_000)

describe('withoutAddress', () => {
  test('takes the address out of a list and keeps the others in their order', () => {
    expect(without(['zoe@x.example', 'Ann@X.example', 'bob@x.example'])).toEqual([
      'zoe@x.example',
      'bob@x.example',
    ])
    expect(without(['ann@x.example'])).toEqual([])
  })

  test('leaves a longer address that ends or starts the same way', () => {
    for (const other of [
      'joann@x.example',
      'jo.ann@x.example',
      'jo-ann@x.example',
      'jo+ann@x.example',
      'ann@x.example.org',
      "o'ann@x.example",
    ]) {
      expect(without([other, `Sent to ${other}.`])).toEqual([other, `Sent to ${other}.`])
    }
    const goesOn = ['ann@x.localhost', 'Sent to ann@x.localhost.']
    expect(withoutAddress(goesOn, 'ann@x.local')).toEqual(goesOn)
  })

  test('takes it out of a text wherever it is quoted', () => {
    expect(without('Refused: Ann <ann@x.example>.')).toBe('Refused: Ann <>.')
    expect(without('No mailbox for ann@x.example.')).toBe('No mailbox for .')
    expect(without("to 'ann@x.example'")).toBe("to ''")
    expect(without('https://x.example/?to=ann%40x.example&n=1')).toBe('https://x.example/?to=&n=1')
  })

  test('takes it out after a separator written as an escape', () => {
    expect(without('/tell?to=zoe%40x.example%2Cann%40x.example')).toBe(
      '/tell?to=zoe%40x.example%2C'
    )
    expect(without('mailto:zoe@x.example%20ann@x.example')).toBe('mailto:zoe@x.example%20')
    expect(without('{"note":"Hello,\\nann@x.example"}')).toBe('{"note":"Hello,\\n"}')
    expect(without(String.raw`Ann \u003cann@x.example\u003e`)).toBe(String.raw`Ann \u003c\u003e`)
  })

  test('leaves a longer address whose first part is written as an escape', () => {
    for (const other of ['jo%2Bann%40x.example', 'andr%C3%A9ann%40x.example']) {
      expect(without(`/tell?to=${other}`)).toBe(`/tell?to=${other}`)
    }
  })

  test('takes it out of a list written as text, its separator with it', () => {
    expect(without('zoe@x.example, ann@x.example')).toBe('zoe@x.example')
    expect(without('ann@x.example;zoe@x.example;bob@x.example')).toBe('zoe@x.example;bob@x.example')
  })

  test('reads objects key by key and keeps every other value', () => {
    expect(
      without({ to: ['ann@x.example'], 'ann@x.example': 1, n: 3, ok: true, none: null })
    ).toEqual({ to: [], '': 1, n: 3, ok: true, none: null })
  })

  test('takes it out of a list whose parts quote it, and drops a part left with marks only', () => {
    expect(without('cc=ann@x.example,bob@x.example')).toBe('cc=,bob@x.example')
    expect(without('to=ann@x.example;cc=bob@x.example')).toBe('to=;cc=bob@x.example')
    expect(without('mailto:ann@x.example,bob@x.example')).toBe('mailto:,bob@x.example')
    expect(without('mailto:bob@x.example,ann@x.example')).toBe('mailto:bob@x.example')
    expect(without('<ann@x.example>,<bob@x.example>')).toBe('<bob@x.example>')
    expect(without('<bob@x.example>, <ann@x.example>')).toBe('<bob@x.example>')
    expect(without('"ann@x.example","bob@x.example"')).toBe('"bob@x.example"')
    expect(without("'ann@x.example';'bob@x.example'")).toBe("'bob@x.example'")
    expect(without('bob@x.example,ann@x.example.')).toBe('bob@x.example')
    expect(without('https://a.example/t?to=ann@x.example,bob@x.example')).toBe(
      'https://a.example/t?to=,bob@x.example'
    )
    expect(without('Ann <ann@x.example>, Bob <bob@x.example>')).toBe('Ann <>, Bob <bob@x.example>')
  })

  test('takes it out of JSON kept as text, which stays JSON and keeps its layout', () => {
    expect(without('["ann@x.example","bob@x.example"]')).toBe('["bob@x.example"]')
    expect(without('{"to":"ann@x.example","cc":"bob@x.example"}')).toBe(
      '{"to":"","cc":"bob@x.example"}'
    )
    expect(without('["ann@x.example", "bob@x.example"]')).toBe('["", "bob@x.example"]')
    expect(without('{\n  "to": "ann@x.example",\n  "n": 1.50\n}')).toBe(
      '{\n  "to": "",\n  "n": 1.50\n}'
    )
    expect(without('{\n  "to": [\n    "ann@x.example",\n    "bob@x.example"\n  ]\n}')).toBe(
      '{\n  "to": [\n    "bob@x.example"\n  ]\n}'
    )
    const twice = JSON.stringify({ body: JSON.stringify(['ann@x.example', 'bob@x.example']) })
    expect(without(twice)).toBe(JSON.stringify({ body: '["bob@x.example"]' }))
    expect(without('Sent: ["ann@x.example","bob@x.example"]')).toBe('Sent: ["","bob@x.example"]')
  })

  test('reads an escape of JSON kept as text as the escape, not as a letter of the address', () => {
    const text = String.raw`{"n":1.0,"note":"for\tina@x.example"}`
    expect(withoutAddress(text, 'tina@x.example')).toBe(text)
    expect(withoutAddress(`see ${text}`, 'tina@x.example')).toBe(`see ${text}`)
    expect(withoutAddress(text, 'ina@x.example')).toBe(String.raw`{"n":1.0,"note":"for\t"}`)
  })

  test('leaves a longer address in a list or a JSON text', () => {
    for (const other of [
      '["joann@x.example","bob@x.example"]',
      'cc=jo.ann@x.example,bob@x.example',
      '<ann@x.example.org>,<bob@x.example>',
      'mailto:jo+ann@x.example,bob@x.example',
    ]) {
      expect(without(other)).toBe(other)
    }
  })

  test('takes it out where HTML writes its signs, or a link encodes it twice', () => {
    expect(without('to ann&#64;x.example')).toBe('to ')
    expect(without('to ann&#x40;x.example')).toBe('to ')
    expect(without('to &#39;ann@x.example&#39;')).toBe('to &#39;&#39;')
    expect(without('r?u=%3Fto%3Dann%2540x.example')).toBe('r?u=%3Fto%3D')
    expect(without('r?u=%253Fto%253Dann%2540x.example')).toBe('r?u=%253Fto%253D')
    expect(withoutAddress('to o&#39;ann@x.example', "o'ann@x.example")).toBe('to ')
    expect(withoutAddress('to=an+n%40x.example', 'an+n@x.example')).toBe('to=')
    expect(withoutAddress('to=an%2Bn@x.example', 'an+n@x.example')).toBe('to=')
  })

  test('leaves a longer address whose apostrophe or plus HTML writes', () => {
    for (const other of ['o&#39;ann@x.example', 'o&apos;ann@x.example', 'jo&#43;ann@x.example']) {
      expect(without(`to ${other}`)).toBe(`to ${other}`)
    }
  })

  test('takes it out after an elision, however its apostrophe is written', () => {
    expect(without("La réponse d'ann@x.example est là")).toBe("La réponse d' est là")
    expect(without("Voir l'ann@x.example, puis qu'Ann@x.example.")).toBe("Voir l', puis qu'.")
    expect(without("la risposta dell'ann@x.example e (all'ann@x.example)")).toBe(
      "la risposta dell' e (all')"
    )
    expect(without("D'ann@x.example vient la réponse")).toBe("D' vient la réponse")
    expect(without('réponse d&#39;ann@x.example')).toBe('réponse d&#39;')
    expect(without('?q=r%C3%A9ponse%20d%27ann%40x.example')).toBe('?q=r%C3%A9ponse%20d%27')
    expect(without('{"note":"Reçu.\\nJusqu\'ann@x.example"}')).toBe('{"note":"Reçu.\\nJusqu\'"}')
  })

  test('leaves an address that starts as an elision does, and a name before an apostrophe', () => {
    for (const other of [
      "d'ann@x.example",
      "zoe@x.example, d'ann@x.example",
      "<d'ann@x.example>",
      "to o'ann@x.example now",
      "to jo-d'ann@x.example now",
      "aujourd'ann@x.example",
      "to rod'ann@x.example now",
      'to o%27ann%40x.example now',
    ]) {
      expect(without(other)).toBe(other)
      expect(without([other])).toEqual([other])
    }
  })

  test('takes it out beside text written without spaces', () => {
    expect(without('担当ann@x.exampleさんへ')).toBe('担当さんへ')
    expect(without('请联系ann@x.example谢谢')).toBe('请联系谢谢')
    expect(without('ユーザーann@x.exampleです。次')).toBe('ユーザーです。次')
    expect(without('joann@x.exampleさん')).toBe('joann@x.exampleさん')
    expect(without('ann@x.example例え.jp')).toBe('ann@x.example例え.jp')
    expect(without('ann@x.example.中国')).toBe('ann@x.example.中国')
    expect(withoutAddress('ann@x.テストです', 'ann@x.テスト')).toBe('ann@x.テストです')
    expect(withoutAddress('山田花子@x.example', '花子@x.example')).toBe('山田花子@x.example')
  })

  test('takes it out before a full stop the next sentence follows at once', () => {
    expect(without('Refused: ann@x.example.Invalid')).toBe('Refused: .Invalid')
    expect(without('Écrit à ann@x.example.À demain')).toBe('Écrit à .À demain')
    expect(without('Sent to Ann@x.example.I will wait.Then')).toBe('Sent to .I will wait.Then')
    expect(without('à ann%40x.example.Merci')).toBe('à .Merci')
    expect(withoutAddress('to ann@desk.Invalid', 'ann@desk')).toBe('to .Invalid')
    for (const other of [
      'ann@x.example.org',
      'ann@x.example.ORG',
      'ann@x.example.Co.test',
      'ANN@X.EXAMPLE.COM',
      'Ann@X.Example.Com',
      'ann@x.example.2 left',
    ]) {
      expect(without(`to ${other}`)).toBe(`to ${other}`)
    }
  })

  test('writes a list back with its separators as they were, however they are spaced', () => {
    expect(without('zoe@x.example ,\t\n bob@x.example  ;ann@x.example')).toBe(
      'zoe@x.example ,\t\n bob@x.example'
    )
    expect(without(' ann@x.example ;  zoe@x.example\n, \u00a0bob@x.example ')).toBe(
      'zoe@x.example\n, \u00a0bob@x.example'
    )
    // Two separators in a row, or one at an end, make it a text and not a list.
    expect(without('ann@x.example , ; bob@x.example')).toBe(' , ; bob@x.example')
    expect(without('ann@x.example, ')).toBe(', ')
  })

  test('takes a time that grows with the length of a text and no faster', () => {
    const address = 'ann@x.example'
    const shapes: Record<string, (size: number) => string> = {
      spaces: (size) => `x.example${' '.repeat(size)}x`,
      'tabs and line breaks': (size) => `x.example${'\t\n\r'.repeat(size / 3)}x`,
      'spaces between separators': (size) =>
        `${address}${`${' '.repeat(999)},`.repeat(size / 1000)}x`,
      'an address between two stretches': (size) =>
        `x${' '.repeat(size / 2)}${address}${' '.repeat(size / 2)}x`,
      'a list between two stretches': (size) =>
        `zoe@x.example${' '.repeat(size / 2)},${' '.repeat(size / 2)}${address}`,
      'near addresses': (size) => `${address.slice(0, -1)} `.repeat(size / 13),
      'addresses one letter apart': (size) => 'joann@x.example'.repeat(size / 15),
      'one line': (size) => `${'a'.repeat(size)} ${address}`,
      'one line of near escapes': (size) => `${address}&#${'0'.repeat(size)}`,
      'one line of elisions': (size) => `${address} ${"d'".repeat(size / 2)}`,
      'one line without spaces': (size) => `${address}${'漢'.repeat(size)}`,
      'one line of quotes': (size) => `x ${address} "${'\\"'.repeat(size / 2)}`,
      'one line of capitals': (size) => `${address}.${'A'.repeat(size)}`,
    }
    const timeOf = (text: string): number =>
      Math.min(
        ...Array.from({ length: 3 }, () => {
          const at = performance.now()
          withoutAddress(text, address)
          return performance.now() - at
        })
      )
    for (const [shape, textOf] of Object.entries(shapes)) {
      // Ten times the length: ten times the time, and a hundred if it grew with its square.
      const growth = timeOf(textOf(100_000)) / Math.max(timeOf(textOf(10_000)), 0.5)
      expect(`${shape}: ${growth < 40 ? 'steady' : `${growth.toFixed()} times`}`).toBe(
        `${shape}: steady`
      )
    }
  })

  test('changes nothing for an empty address', () => {
    expect(withoutAddress('a  b', ' ')).toBe('a  b')
  })
})

describe('jsonTextWithoutAddress', () => {
  test('cleans a stored document as the value it spells', () => {
    expect(cleaned('{"to": ["ann@x.example", "bob@x.example"]}')).toBe('{"to":["bob@x.example"]}')
    expect(cleaned('"ann@x.example"')).toBe('""')
  })

  test('answers the very same text when it does not hold the address', () => {
    for (const text of ['{"to": "joann@x.example"}', '{"n": 1.0}', 'not json']) {
      expect(cleaned(text)).toBe(text)
    }
  })

  test('answers for a document too deep to walk', () => {
    expect(cleaned(deep('"ann@x.example"')) === deep('""')).toBe(true)
  })
})
