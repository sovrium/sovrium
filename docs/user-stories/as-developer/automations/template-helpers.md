# Template Formatting Helpers

> **Feature Area**: Automations - Templates
> **Schema**: `src/domain/models/app/automations/`

## US-AUTOMATIONS-TEMPLATE-HELPERS: Template Formatting Helpers

**As a** developer,
**I want to** format and transform data directly in automation templates,
**so that** I can manipulate text, dates, numbers, and logic without writing code actions.

### Syntax

```yaml
# Function-call prefix syntax
{{helperName argument1 "argument2" ...}}

# Nesting with parentheses
{{helperName (otherHelper value) "arg2"}}
```

### Configuration Examples

```yaml
automations:
  - name: process-order
    trigger:
      type: webhook
    actions:
      - name: formatOrder
        type: http
        operator: request
        props:
          url: https://api.example.com/orders
          method: POST
          headers:
            Authorization: 'Bearer $env.API_KEY'
          body:
            # Text helpers
            name: '{{uppercase trigger.data.name}}'
            slug: '{{slugify (lowercase trigger.data.title)}}'
            excerpt: '{{truncate trigger.data.description 100 "..."}}'
            cleanHtml: '{{stripHtml trigger.data.content}}'

            # Number helpers
            total: '{{number (round (multiply trigger.data.price trigger.data.qty) 2)}}'
            formatted: '{{formatCurrency trigger.data.total "USD"}}'

            # Date helpers
            date: '{{formatDate trigger.data.createdAt "YYYY-MM-DD"}}'
            deadline: '{{formatDate (addDays trigger.data.createdAt 30) "MMMM DD, YYYY"}}'
            daysAgo: '{{dateDiff trigger.data.createdAt (now) "days"}}'

            # Logic helpers
            status: '{{switch trigger.data.status "active" "Active" "inactive" "Paused" "Unknown"}}'
            name: '{{default trigger.data.name "Anonymous"}}'
            label: '{{if (gt trigger.data.total 100) "Premium" "Standard"}}'

            # Extraction helpers
            email: '{{extractEmail trigger.data.message}}'
            domain: '{{extractDomain trigger.data.url}}'

            # Encoding helpers
            hash: '{{sha256 trigger.data.payload}}'
            encoded: '{{base64Encode trigger.data.credentials}}'

            # Collection helpers
            tags: '{{join trigger.data.tags ", "}}'
            firstItem: '{{first trigger.data.items}}'
            count: '{{length trigger.data.items}}'
```

### Helper Categories

| Category   | Count | Key helpers                                                     |
| ---------- | ----- | --------------------------------------------------------------- |
| Text       | 32    | uppercase, lowercase, capitalize, slugify, trim, replace, split |
| Number     | 18    | round, ceil, floor, add, multiply, formatCurrency               |
| Date/Time  | 22    | now, formatDate, addDays, subtractDays, dateDiff, startOf       |
| Extraction | 10    | extractEmail, extractUrl, extractNumber, regex                  |
| Collection | 17    | first, last, join, keys, values, pick, length                   |
| Logic      | 15    | if, default, coalesce, switch, eq, gt, lt                       |
| Encoding   | 10    | base64Encode, encodeUri, md5, sha256                            |
| Type       | 7     | json, number, boolean, string, typeof                           |

Counts are the lengths of the eight category arrays in `ALL_HELPERS`
(131 total). Every `add*` date helper has a matching `subtract*` — a ragged
grid is a trap, since an unknown helper in argument position renders EMPTY
rather than erroring. There is deliberately **no** `toTimezone`: an instant
carries no
zone, so the zone is an argument to the call that renders or truncates it —
`{{formatDate value "yyyy-MM-dd" "Europe/Paris"}}`, `{{startOf value "day"
"Europe/Paris"}}`.

### Regex patterns

`regex` and `matchAll` compile their pattern argument, and the match runs on
the server's only thread. So the pattern must be a quoted string written in the
configuration: a pattern that reaches the helper from data — a trigger field, a
step output, a variable, or a subexpression — is refused, and the expression is
kept as its own source text, as an unknown helper is. A pattern the author
wrote is compiled as written; when it backtracks past the JavaScript engine's
limit, the engine reports no match rather than an error, so the helper renders
an empty string even where the text matches.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                              | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-TEMPLATE-HELPER-001 | Text helpers (uppercase, lowercase, capitalize, trim) transform                                                                                                                                        | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-002 | Case helpers (titleCase, camelCase, snakeCase, kebabCase)                                                                                                                                              | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-003 | String manipulation (replace, truncate, split, substring)                                                                                                                                              | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-004 | HTML helpers (slugify, stripHtml, escapeHtml)                                                                                                                                                          | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-005 | Number arithmetic (add, subtract, multiply, divide, modulo)                                                                                                                                            | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-006 | Number formatting (round, ceil, floor, toFixed, formatCurrency)                                                                                                                                        | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-007 | Date formatting (formatDate with YYYY-MM-DD tokens)                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-008 | Date manipulation (addDays, subtractDays, dateDiff)                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-009 | Date utilities (now, today, startOf, endOf)                                                                                                                                                            | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-010 | Data extraction (extractEmail, extractUrl, extractNumber)                                                                                                                                              | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-011 | URL extraction (extractDomain, extractPath)                                                                                                                                                            | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-012 | Collection access (first, last, at, length, keys, values)                                                                                                                                              | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-013 | Collection manipulation (join, slice, pick, omit, unique)                                                                                                                                              | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-014 | Logic conditional (if, default, coalesce, switch)                                                                                                                                                      | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-015 | Logic comparison (eq, ne, gt, gte, lt, lte, and, or, not)                                                                                                                                              | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-016 | Encoding (base64Encode, base64Decode, encodeUri, decodeUri)                                                                                                                                            | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-017 | Hashing (md5, sha256)                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-018 | Type coercion (json, number, boolean, string, typeof)                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-019 | Nested helpers compose correctly: {{uppercase (trim step.text)}}                                                                                                                                       | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-020 | {{now}} returns current ISO timestamp (replaces currentDateTime)                                                                                                                                       | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-021 | A pathological regex pattern taken from trigger data finishes within a bound while the server keeps answering                                                                                          | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-022 | A regex pattern taken from data is refused and kept as its source text, as an unknown helper is, while an authored pattern still matches                                                               | ✅     |
| APP-AUTOMATION-TEMPLATE-HELPER-023 | An authored regex pattern is judged within a fixed step budget: past it the pattern renders no match even where the text matches, and a pattern the matcher does not read renders no match on any text | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/template.ts`
- **Helper Registry**: `ALL_HELPERS` array with 8 category arrays
