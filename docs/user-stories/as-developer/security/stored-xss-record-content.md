# Stored XSS: Record Data Reaching HTML Sinks

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/domain/models/app/pages/substitute-record-vars.ts`, `src/presentation/render/elements/html-element-renderer.tsx`, `src/presentation/render/page/structured-data.tsx`
> **E2E Specs**: `specs/security/stored-xss-record-content.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A record value is data, wherever a page prints it. It may have been typed by
anyone, a visitor who never signed in included, so the page that shows it
decides nothing from what it contains.

- **In page content**, the author's template decides whether a string is markup
  or text, and it decides before any record value is read. A `$record` value is
  written as text: `content: '$record.bio'` prints the biography, whatever
  characters it holds.
- **In JSON-LD**, the block goes through a serializer that escapes `<` and `/`,
  so a value cannot end the element it sits in, at any depth of `meta`. The
  value reads back whole.
- **In an address** (`href`, `src`, `action`, `formaction`), a record value that
  sets the whole address is written only when it is a web address or a same-site
  path.

The rule is held where the value is **printed**, not where it is stored: a plain
text field keeps exactly what was typed (API-TABLES-RECORDS-UPDATE-020), whether
it came from the records API or from a form.

---

## US-SECURITY-STORED-XSS-RECORD-CONTENT: Record data cannot reach an HTML sink unescaped

**As a** developer deploying a Sovrium app with any public write surface,
**I want to** have record values escaped before they reach a page's HTML content
or its JSON-LD metadata,
**so that** an anonymous visitor cannot store script that later executes in
another visitor's browser.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                   | Status |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-XSS-001        | A payload stored through a public form renders as escaped text in page content: no element is created and no script runs                                                                                                                                                    | ✅     |
| API-SECURITY-XSS-002        | The same stored value renders as readable text when the template does not begin with the record reference (contrast control)                                                                                                                                                | ✅     |
| API-SECURITY-XSS-003        | A record value containing `</script>` cannot terminate the JSON-LD element; the emitted block stays valid JSON and carries the value as data                                                                                                                                | ✅     |
| API-SECURITY-XSS-004        | A record value that sets the address of an author link or image (`href`, `src`, `action`, `formaction`) is written only when it is a web address or a same-site path; any other value leaves the address empty, and a value placed after the author's own path is untouched | ✅     |
| API-SECURITY-XSS-REGRESSION | An anonymous visitor cannot store script that runs in another visitor's browser, through either sink                                                                                                                                                                        | ✅     |

### Implementation Notes

- The load-bearing oracle is **execution**, not markup shape: each payload sets
  a sentinel on `window`, and the specs assert it stayed `undefined`. An
  escaping fix that missed one character class would still yield a live
  element, and only execution tells "escaped" from "mangled but live".
- Each test also asserts the payload is **present as visible text**. Without
  that, "no `<img>` in the DOM" would hold trivially against a build that
  rendered nothing, dropped the field, or 500-ed.
- `API-SECURITY-XSS-002` is the contrast control: same data, same sink, same
  page, and only the template prefix differs. The payload must stay readable text
  there too, so an escape that dropped the value would fail it.
- The contrast lives on its own page (`/pc/:slug`) because the execution
  sentinel is a single `window` flag, shared by everything on a page.

### Implementation References

- **Substitution**: `src/domain/models/app/pages/substitute-record-vars.ts`
- **HTML sink**: `src/presentation/render/elements/html-element-renderer.tsx:35-73`
- **JSON-LD sinks**: `src/presentation/render/page/structured-data.tsx:103-146`
- **Meta deep-substitution**: `src/presentation/render/resolve/page-collection-resolver.ts:157-192`
- **Form write**: `src/application/use-cases/forms/submit-form.ts`
- **Rich-text write**: `src/application/use-cases/tables/record-rules.ts`
- **Canonical sanitiser (standing rule S2)**: `src/domain/kernel/sanitize/html-sanitization.ts`
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md`

---

## Regression Tests

| Spec ID                       | Workflow                                                                     | Status |
| ----------------------------- | ---------------------------------------------------------------------------- | ------ |
| `API-SECURITY-XSS-REGRESSION` | Anonymous submission stored verbatim, then rendered inert through both sinks | ✅     |

---

## Coverage Summary

| User Story                            | Title                                           | Spec Count              | Status  |
| ------------------------------------- | ----------------------------------------------- | ----------------------- | ------- |
| US-SECURITY-STORED-XSS-RECORD-CONTENT | Record data cannot reach an HTML sink unescaped | 3 @spec + 1 @regression | Covered |
| **Total**                             |                                                 | **4 tests**             |         |
