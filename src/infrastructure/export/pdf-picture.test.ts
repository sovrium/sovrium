/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { deflateSync } from 'node:zlib'
import { PDFDocument, PDFImage } from '@cantoo/pdf-lib'
import { describe, expect, spyOn, test } from 'bun:test'
import { Effect } from 'effect'
import { PdfEditor } from '@/application/ports/services/pdf-editor'
import { SignaturePdf } from '@/application/ports/services/signature-pdf'
import { convertImage } from '@/infrastructure/storage/image-processor'
import { PdfEditorLive } from './pdf-editor-live'
import { embedPng } from './pdf-picture'
import { SignaturePdfLive } from './signature-pdf-live'

/** One short stroke on a 120 x 40 canvas, as each browser's own `toBlob` writes it. */
const SAFARI =
  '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'
const CHROME =
  'iVBORw0KGgoAAAANSUhEUgAAAHgAAAAoCAYAAAA16j4lAAAH9UlEQVR4AexZD4wU1Rn/vtm74w4EkcLdzoSiyJ+7GSuh' +
  'pppYU7RWA15oFdKapqgFayg3c2cFiUmRtokWbYKUttzOAg22WlrTWBVtTpTaUOyf2NTUUpuZOzhBJZ3ZPQ4aCG2BvZ3X' +
  '39vb3TOUW/ZgD93dmew3M+//932/93vvm7cKhVdFeyAEuKLhJQoBDgGucA9UuHkhg0OAK9wDFW5eyOAQ4Ar3QIWbV60M' +
  'rnBYh8wLAR7yRUW+hQCXMayN07/RdOm0tssKmRACXMg7H+EyVbfW1jQMJMZdovQWAjkE+CMM4tlUu+zK5ZeqhvkyMz2a' +
  'LZ80ZgwNy+KqBzhqrLhObbHWabr1J80w39cMS0hRDes9sKQrarQtm9x87/isMz/UR3S2eW1Dfc3bTHybVEQQJYWgG/v2' +
  'xw/I9NmkagGO6larppt7FYr8mRVaQ0zXE/HHKXsx0TSwpFUh5ck6pb5PNczt0Za2G7PFF/2hGW0dSg3/gbI6CiH28EDq' +
  'E74be50KXFUHsAxMAOxvFKYuYp6T8w0c1g/ZRYLWgxmPgxkvEIlDmXLmeiZeoijK71TDcjE52qZOXdmQKRvl2xTDnIuV' +
  'ZDeR8iMMVQchEdBjvmvf5O3b2i/ThaSqAI42m5+NNKT+DmBvyThF0H8DQe2nBtJT4bApkPmeG3vId2JrwIzFnmNPS5GY' +
  'FQT0HYCelG2YqAWTw06PP5XUWsz1ACAq80stTTNWNGq6ta2W+C2sJDcN9i/+JdLiNr879vBg+tz3MwA+d4NyraE1t9+g' +
  'KPQyEzdKG8DQN1Ms5iTcWOzIvs3/lHlnk8OO3Zvojj3iO7GoIHEXxJX1mHk8KbwaAPgSCAA9U+ZfsFyxtD6qm99SxigH' +
  'ieneXH8Yd0twOtLs99iv5PKKeY4awI3NbXOwtMzTZre3TJrZMaEYZUarzuQWazZFgl8Tllo5hhBiHRh6rQRPposV37F/' +
  'DjECClrB6Ffz7QAEgN6vGeZbqm5+t7HF/HS+rJgXgKoZ1u1o+5TaMC6pMD+CiTh2sKnYnQ54DsZdkejddHgwr/h7yQDW' +
  'jOXToOT9qm49rxnm0ZqIspeZ9lCNcOvrgmPIf1czrCcx279c6LuteNWLqxmd2TGllmkXEWc+JYK0+JLv2mvpAq6EE98J' +
  'Ri+gdNACoLeSECcHu+O5zPxwjcJ/VHXzuGaYL0UNc7VqtH1GMnwyonG5d6vN7Z+KtphL5RKvGuZOrWHcUbTfgbb3MFOG' +
  'DJiE7yLvDs+xb052d76N9/P6XTDAjTM7ZsCYp4hq34MGP4SCiyjrTPrAhfzLkVxGTM/g4/yoqlt7oob5INg9Ffmj8tO0' +
  '5WO5NnglOzZwEKsSPfavSjWY1xPv8Z3Y10+mIk3o/D4EZQiGBntnuYQTf14hXs+kvC4ZXhdpOB5MOP0fjoi/KAr/hLDE' +
  'M/EC+CQTsGEZPgFgn6ZAzMcknO45sRfpAi/lfNtrzW3Nqm7+rKYu6IUx9+T7EeINKLkRy9idYMvNgoK7IWsw038BcXL1' +
  'mGmeQvwE2H1I1a3nwexbc2WleIIxUTGxdjfGuWawP9EJp20cfC/t/WjvpuOea2/zwDYEZSpRcD/2+BdgbyYwKzSaIHEA' +
  '/nqG0ny779jjoeNXvW4bK06hVsWXKcVXHaoJQO6jiNLNzHflcwXFTtDJj8HQ66HkKixjz4Itu30nvh3yuO/ElkCuSp9K' +
  'N8GgtR80npkWEdMuTTf3qUbbinyf5/kil8BaQX9loutkFxjrOc+xO+T7aAv29YTnxDf5bmyxj8AsneYrRcALgkAsQ8T+' +
  'EHSREfAdaZG+2nNi7Dv2DPjrK15P50ujoduIAVYRRACQHw8pI34b0MBVnhtrP+5sk3vJUNFZ3pLvbO7zXXudNJ5EsIiE' +
  '6MpXY57FpMRVw0pEsXdNML42iUZwTbzigYnQ7/tyCSRmMAmNhbAx1hfx9qH8kj2dB/3uzlcT3fZPEbGvhy6PeVh6k+7m' +
  'f1wMhUYEsKpbTzOCiJxiYOIqz7FvSThb8ktvrqyYp+fGd3iuvVAyPyCxmkj0ynZgXpOCvesSqj+CMbtUw1zShO9CWTac' +
  'RHXLGjv29AHotzJXB9+vS9G/lUtX41Mp1mhNt37JTHfL+gC2X1AwD0wsyZ4mmZ9w7A2YLLMCESwEq1+T40jBmK1MvD0y' +
  'JpLUdNNTdfM5VbceaDKsz4HlD2qG9SLSxxSmTiLORMqYKIewF34S368I/qiIq3KrFAWwalgbiOnOrBv2nk4Hc30n/vts' +
  'uqSPhBvvAutuHUgFMwDUBhwdHskPgGWXmRcz08YI0WsKgjSUfQHp3KdFPyLQb6aIDOyFf0NZ1f+Uc3lAHnIz0SpZD5Hh' +
  'm+kjDTcUOvmR9UohffiHBIxe7bmxyQEOFgIhvo2VYwdEfh/mh0C6H4zvgm4rB5ime9329wDuiXyFKn8pCDDObhGcKPKQ' +
  'Gz6kgyKltCaTT/z7Yvss4cR3Jlz7Ud+1F0GmZ/bsIMD5bOpypKeA8Qt9N/aDENj/R2ZYgOUJkBLhZzNNhDg2QAPzz+eo' +
  'LNO+xLfMnt0d3+M5W98vcdcV192wAAdEE0jgCA6SJrHgsLtlf8VZXwUGDQtwX++md1JMV4sBuibpxt+oAl9UpInDAiyt' +
  'xZ7W6++3M3+PyXQo5eeBggCXnzmhxmd6oDDAZ9YO02XngRDgsoNsZAqHAI/MX2VXOwS47CAbmcIhwCPzV9nVDgEuO8hG' +
  'pvD/AAAA//+ztgXEAAAABklEQVQDAMqgHH4nIDkKAAAAAElFTkSuQmCC'
const FIREFOX =
  'iVBORw0KGgoAAAANSUhEUgAAAHgAAAAoCAYAAAA16j4lAAAFyklEQVR4Xu2Za2wUVRiG3/dMt5aScNO2uxtFkIZ2u0qI' +
  'QX5oNDQx8UKiBIVENKRBRLtbAmL8oSJ/TCQxXIywW0BFTcRoxAskGi9EBKJANAqBtstFRcTdlmLlLm135jOzZU6q9gpb' +
  'TGfn+TXn/XZ3zpxnLufMEh6uhq4+Og9PsNvxrmCX4wl2OZ5gl+MJdjmeYJfjCXY5nmCX4wkexBSPXVDSara1nTpa+2d3' +
  'h+EJHqQEKqqfIdSLAFrOn/eNO3nk5ZNdHYoneJAx8oZ5wwuu8r1D4l6n65Zljm1MrDnS1aHkvGB/+InJNI37SVSCci3A' +
  '6+yBEeAoBPuF1sa02brxxIH1Z5xB+7/wj4/covLwQac+NkEwM9UQ295dn3JWsD8UvVdBloKcoEejO0QuCPGBWPJqY6J2' +
  'm86vIMHySA0UlwPIt3crIttoph9MHlx3oqdu5Jxge2KSV9D+Nsg79Sh0DJg9UD8Q3CtEGoJyUiY5V4uDAAkRvJJ3Jv/N' +
  'Y8dW/qULA0RRODLRJ1gBsNLJxMKLqUTsOafdEzkl2F8WqaSBdwkWOwNgCWraTfPjPw6u+d3JOlMUjpQaFh4iGSVQ4uQi' +
  'coaCte0GljfXxRudPFuUjHui2Mg3loKYo0PIn2JiVupA/DMd9ULOCA6W1dwGZW0BWWAfuAi+Tyt5qLkuftgZjN4IltfM' +
  'EmUtJhjSoY1gfbuSpf35rW4ZU1UQGFL4FIhnCRY6sUDWSpvxfOPhVc1O1hcGTHBxWfUEQ6kRNHn8gsVky+FVp3XxCnNN' +
  'eXR8vpJdAEfau+7PLa4rAmWRu2FwIYG7dJhB9ojgE1Pw6fFE/Fsd98aYqoJg4dC7RGQ6wGkkhukaZKtpqQVNidX7dNQP' +
  'siY4GJ43GuKbJoIppExxBtNBBL+S+AqCL86dsz7vaXGeTfyl84vos74jcb3dtmDNbKyvfd+pXw7BsuoyMdQiisx27gwO' +
  'mVs48bUFbCdkd5pMSfpCU8G54WlzaHtYKGEFuVEUwhROATFEf7nj+0dILkzWxzbp8BK4bMHFpfPHGT5zCcnZOuwDItgu' +
  'lM1tbcZ7LYdXHdOFLBIMziuU4b4dJG622yKyKNUQX+nUs8Wo0vnDCnzmDBAPd54M9ReBnIXgQwo2JBPxL3ThMrhkwZmz' +
  'V3ExyUd0aCOyS4CdQtkJkydoIAjIaEDdCGAigQr92YuI4CMCtcmG2Jc6vEyKwhF/nnATgckdiaxO1sfnd2wPHPZ+fSIz' +
  'RFQliFs7T8y6QiA/Q7Cblno3eWD1Zl3IEpckOBiKzgXxqg5sBLGz6sKS03Wvt+isC+zZocpXjxGIggzogo3IIaGsSNXX' +
  'rtHZJRAoq5lEZW12ft8+gVINselO/UpSUlYzVhHjBVYAZBEJH4E6U8yfmhrW7B/ovvRbcCAUfYHEYh1Atlo0axrr1tbr' +
  'qI8EQ9XTAM4FOVWHmXMFTQJZdp6t63s7YTozYszCEUOGtNmPiyd1KBJPNsSjup1j9EtwsCLyBsAqp52tZ9qw8KOjCuWq' +
  'OQp4HGCpLnRcfZ9SuKHVSm/rbq1q4w9Fo4ryQufJnWWhqjERe8tp5yJ9FhyoiG4gMMvezrz1oUxP1dfucOrZwh+qnqrA' +
  'hf9+02QjgmZAvgG4zSL2ETJRgXd0zNz/sbT4rZ24r7kuvkdHOUqfBAdD0ZdAPH2xubc1bU7t6WrKBiXjq28w8hiBsArE' +
  '1brQE4I/ILKs3cDq5rr4WZ3nML0K9ociEUXGMg2RH82Wwtubmpadu1i+Ivgrqu+BcBKRWe5MJDnG2bF9NyGwW8AtaSWv' +
  'eWL/SY+CA+U1D1DJRnvbXnhLuzG5v6/KBoLMM9vMv0kZ5i/JunVHdcHjP3Qr2H4DpPKt45mGyKk24eQTidjBi2WPQUK3' +
  'gu03VHk+M7NOMyGVTQ21u5yax+ChW8E29l9leW3wpQ7FG3ToMajoUbDH4McT7HI8wS7HE+xyPMEuxxPscjzBLscT7HL+' +
  'BvlpNEfciCSNAAAAEGRlQkc4MzQzNUM1MEIxMDc5REEwiritnwAAAABJRU5ErkJggg=='

const bytesOf = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'))

const part = (type: string, data: Uint8Array) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const framed = Buffer.alloc(body.length + 8)
  framed.writeUInt32BE(data.length, 0)
  body.copy(framed, 4)
  framed.writeUInt32BE(Bun.hash.crc32(body), body.length + 4)
  return framed
}

/** A transparent PNG of `width` x `height`, with the pixels of its first `rows` rows. */
const pngOf = (width: number, height: number, rows = height) => {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6], 8)
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      part('IHDR', header),
      part('IDAT', deflateSync(Buffer.alloc((width * 4 + 1) * rows))),
      part('IEND', Buffer.alloc(0)),
    ])
  )
}

/** The colours and the transparency the library reads in a PNG. */
const pixelsOf = async (png: Uint8Array) => {
  const image = await (await PDFDocument.create()).embedPng(png)
  const read = (image as unknown as { readonly embedder: { readonly image: object } }).embedder
    .image as { readonly rgbChannel: Uint8Array; readonly alphaChannel: Uint8Array }
  return {
    ...{ width: image.width, height: image.height },
    colours: Buffer.from(read.rgbChannel).toString('base64'),
    transparency: Buffer.from(read.alphaChannel).toString('base64'),
  }
}

const redraw = (drawing: Uint8Array) =>
  Effect.runPromise(
    Effect.flatMap(SignaturePdf, (pdf) => pdf.redrawMark(drawing)).pipe(
      Effect.provide(SignaturePdfLive)
    )
  )

const fromImages = (pictures: readonly Uint8Array[]) =>
  Effect.runPromise(
    Effect.flatMap(PdfEditor, (pdf) =>
      pdf.fromImages(pictures, { pageSize: 'A4', orientation: 'auto', fit: 'contain', margin: 0 })
    ).pipe(Effect.flip, Effect.provide(PdfEditorLive))
  )

describe('embedPng', () => {
  test('embeds the picture the image pipeline draws', async () => {
    const document = await PDFDocument.create()
    const embedded = spyOn(document, 'embedPng')
    const image = await embedPng(document, bytesOf(SAFARI))
    expect(embedded).toHaveBeenCalledTimes(1)
    expect(embedded.mock.calls[0]?.[0]).toEqual(await convertImage(bytesOf(SAFARI), 'png'))
    expect({ width: image.width, height: image.height }).toEqual({ width: 120, height: 40 })
  })

  test('refuses an incomplete picture', async () => {
    const document = await PDFDocument.create()
    await expect(embedPng(document, bytesOf(CHROME).slice(0, 400))).rejects.toThrow()
  })
})

describe('redrawMark', () => {
  test.each([
    ['Safari', SAFARI],
    ['Chrome', CHROME],
    ['Firefox', FIREFOX],
  ])('keeps every pixel of a signature drawn in %s', async (_browser, drawing) => {
    const redrawn = await pixelsOf(await redraw(bytesOf(drawing)))
    expect(redrawn).toEqual(await pixelsOf(bytesOf(drawing)))
  })

  test('takes a drawing of 2000 x 800 pixels, and refuses a larger one', async () => {
    expect((await redraw(pngOf(2000, 800))).length).toBeGreaterThan(0)
    await expect(redraw(pngOf(2001, 10))).rejects.toThrow('2001 x 10')
    await expect(redraw(pngOf(10, 801))).rejects.toThrow('10 x 801')
  })
})

describe('the pictures of a PDF', () => {
  test('are opened one at a time, each written before the next is opened', async () => {
    const state = { open: 0, most: 0 }
    const openPng = PDFDocument.prototype.embedPng
    const write = PDFImage.prototype.embed
    const opened = spyOn(PDFDocument.prototype, 'embedPng').mockImplementation(async function (
      this: PDFDocument,
      png
    ) {
      state.open += 1
      state.most = Math.max(state.most, state.open)
      return openPng.call(this, png)
    })
    const written = new WeakSet<PDFImage>()
    const embedded = spyOn(PDFImage.prototype, 'embed').mockImplementation(async function (
      this: PDFImage
    ) {
      await write.call(this)
      if (!written.has(this)) state.open -= 1
      written.add(this)
    })
    try {
      const built = await Effect.runPromise(
        Effect.flatMap(PdfEditor, (pdf) =>
          pdf.fromImages([SAFARI, CHROME, FIREFOX].map(bytesOf), {
            ...{ pageSize: 'A4', orientation: 'auto', fit: 'contain', margin: 0 },
          })
        ).pipe(Effect.provide(PdfEditorLive))
      )
      expect(built.pages).toBe(3)
      expect(opened).toHaveBeenCalledTimes(3)
      expect(state).toEqual({ open: 0, most: 1 })
    } finally {
      opened.mockRestore()
      embedded.mockRestore()
    }
  })

  test('a picture over the limit is refused, and its position is named', async () => {
    const refused = await fromImages([bytesOf(CHROME), pngOf(7100, 7100, 1)])
    expect(refused).toMatchObject({
      index: 1,
      message: 'is 7100 x 7100 pixels, above the limit of 50 million pixels',
    })
  })

  test('a picture that cannot be read is refused at its position', async () => {
    const refused = await fromImages([bytesOf(CHROME), bytesOf(SAFARI).slice(0, 400)])
    expect(refused).toMatchObject({ index: 1, message: 'could not be read as a picture' })
  })

  test('a mark over the limit is refused, naming its size', async () => {
    const blank = await PDFDocument.create()
    blank.addPage([595, 842])
    const page = await blank.save()
    const refused = await Effect.runPromise(
      Effect.gen(function* () {
        const editor = yield* PdfEditor
        const pdf = yield* editor.open(page)
        return yield* Effect.flip(
          editor.mark(pdf, {
            content: { kind: 'image', bytes: pngOf(7100, 7100, 1), width: 'half-page' },
            pages: [{ index: 0 }],
            opacity: 1,
            angle: 0,
            placement: { at: { x: 0, y: 0 } },
          })
        )
      }).pipe(Effect.provide(PdfEditorLive))
    )
    expect(refused.message).toBe(
      'image is 7100 x 7100 pixels, above the limit of 50 million pixels'
    )
  })

  test('only one place opens a picture for a PDF', async () => {
    const root = new URL('../../', import.meta.url).pathname
    const files = await Array.fromAsync(new Bun.Glob('**/*.{ts,tsx}').scan({ cwd: root }))
    const sources = files.filter((file) => !/\.(test|generated)\.tsx?$/.test(file))
    expect(sources.length).toBeGreaterThan(1000)
    const opening = await Promise.all(
      sources.map(async (file) => {
        const text = await Bun.file(`${root}${file}`).text()
        return /\.(embedPng|embedJpg|embedSvg|drawSvg)\(/.test(text) ? [file] : []
      })
    )
    expect(opening.flat()).toEqual(['infrastructure/export/pdf-picture.ts'])
  })
})
