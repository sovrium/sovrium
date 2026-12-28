/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ByteSample } from '@/domain/kernel/identity/attachment-content-type'

/**
 * A posted file whose bytes wait in a spool on disk. It is a `File` to every
 * reader of the body, and carries the sample of its two ends the content
 * judge reads, so admitting it never reads it whole.
 */
export class SpooledFormFile extends File {
  readonly #content: Blob
  readonly sample: ByteSample

  constructor(
    content: Blob,
    part: { readonly name: string; readonly type: string },
    sample: ByteSample
  ) {
    super([], part.name, { type: part.type })
    this.#content = content
    this.sample = sample
  }

  /** The bytes as the store reads them: the spool, streamed from disk. */
  get content(): Blob {
    return this.#content
  }

  override get size(): number {
    return this.#content.size
  }

  override arrayBuffer(): Promise<ArrayBuffer> {
    return this.#content.arrayBuffer()
  }

  override bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return this.#content.bytes()
  }

  override stream(): ReadableStream<Uint8Array<ArrayBuffer>> {
    return this.#content.stream()
  }

  override text(): Promise<string> {
    return this.#content.text()
  }

  override slice(start?: number, end?: number, contentType?: string): Blob {
    return this.#content.slice(start, end, contentType)
  }
}
