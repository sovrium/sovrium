# HTML Sanitization - XSS Prevention

## Overview

**Package**: `sanitize-html` ^2.18.1
**Canonical API**: `sanitizeRichTextHTML` from `@/domain/utils/html-sanitization`
**Purpose**: Strip malicious/unsafe markup from user- and record-provided HTML before it is rendered, preventing Cross-Site Scripting (XSS).
**Layer**: Domain utility, consumed wherever HTML is rendered (SSR routes, island hydration, record display).

## Why `sanitize-html` (and not browser DOMPurify)

Sovrium runs on **Bun** with **server-side rendering**, so its sanitizer must work without a
browser DOM. `sanitize-html` is a **DOM-free, parser-based** sanitizer: it parses HTML with a
tokenizer (no `window`/`document` required), applies an allowlist of tags and attributes, and
returns safe markup. `dompurify` needs a live browser DOM, so it is never used here
(`package.json` carries `sanitize-html` ^2.17.6).

## Canonical Sanitizer

There is exactly **one** sanitizer in the codebase: `sanitizeRichTextHTML`,
exported from `src/domain/kernel/sanitize/html-sanitization.ts`.

```typescript
import { sanitizeRichTextHTML } from '@/domain/utils/html-sanitization'

// Sanitize user/record HTML before rendering it
const safeHtml = sanitizeRichTextHTML(untrustedHtml)
```

## Standing Rule (CLAUDE.md S2)

Per the pre-launch security baseline, rule **S2**:

> When rendering HTML from user/record data, sanitize via the single canonical
> `sanitizeRichTextHTML` (`@/domain/utils/html-sanitization`) — never add a second
> sanitizer, never use browser-only `dompurify` under SSR.

- **Single source of truth**: do NOT introduce a second sanitization helper.
- **Never** reach for `dompurify` (or any browser-DOM sanitizer) in server code.
- All Tiptap / rich-text HTML stored as TEXT must pass through `sanitizeRichTextHTML`
  before server-side rendering.

## References

- `sanitize-html`: https://github.com/apostrophecms/sanitize-html
- CLAUDE.md — Pre-Launch Security (rule S2)
- `@docs/architecture/patterns/pre-launch-security-checklist.md`
