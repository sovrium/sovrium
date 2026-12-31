---
# No `expect:` guard on purpose. The app is ONE file, so every call, with or
# without `path`, is answered as `app.yaml`: a guard here aborted valid calls
# that omitted the argument.
---

{
  "path": "app.yaml",
  "content": "name: workshop\ndecisions:\n  - id: ADR-003\n    title: Quote lines in their own table\n    status: accepted\n    date: '2026-03-12'\n    deciders: [Léa Fontaine]\n    touches: [tables › quote_lines, tables › quotes]\n    context: A quote has between one and forty lines and the monthly report sums lines across quotes.\n    decision: Lines live in a quote_lines table with a relation to quotes and not in a JSON field.\n    consequences: The report is a plain rollup. Editing a quote touches two tables.\ntables:\n  - id: 1\n    name: quotes\n    fields:\n      - { id: 1, name: number, type: single-line-text, required: true }\n      - { id: 2, name: customer_name, label: Customer name, type: single-line-text }\n      - {\n          id: 3,\n          name: lines,\n          type: relationship,\n          relatedTable: quote_lines,\n          relationType: one-to-many,\n        }\n  - id: 2\n    name: quote_lines\n    fields:\n      - { id: 1, name: description, type: single-line-text }\n      - { id: 2, name: amount, type: currency, currency: EUR }\n",
  "sha256": "aff8cd7c5d075f254afc2898c4bf33ceb007766f03a52f11e73eb99a720672f1"
}
