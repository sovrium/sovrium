# Searching Records

> Search a whole table with one word, typos forgiven, and the size limits every list request is held to.

Use when the person asks: "find the contact named Zinc", "search all clients for this word", "the search should forgive a typo", "find Élodie when I type elodie", "why does my long filter answer 400".

## Operation

`GET /api/tables/:tableId/records?q=…` matches across the whole table whatever the capitals and the accents: `elodie` finds « Élodie » and « ÉLODIE ». `total` counts the matches, and it combines with `filter`.

```bash
curl -b cookies.txt "http://localhost:3000/api/tables/contacts/records?q=zinc"
```

## Constraints on search

- `q` reads text-shaped fields: text, long text, rich text, email, URL, phone, single-select, status, code and barcode. Numbers, dates, booleans and computed fields are not searched.
- When the table declares `fullTextSearch`, `q` searches those fields by word instead (**Full-Text Search**). Accents count there on PostgreSQL.
- One letter stands for one letter: `oe` does not find `œ`, nor `ss` `ß`.
- A `filter` compares accents as written; only `q` sets them aside.
- When nothing matches exactly, `q` tries again in text, long text, rich text, email and URL fields, finding whole words one wrong, missing, extra or swapped letter away from a word of 4 to 20 letters, the first two letters kept. `total` counts those matches. No setting; no PostgreSQL extension.
- A typo is not corrected inside a quoted phrase, in a query of more than four words, or in the last words of a very long query. On PostgreSQL it is not corrected inside an email or web address either, unless the field declares `fullTextSearch`.
- `q` searches only the fields you may read. A table with none matches nothing.

## Constraints on request size

A list request over a limit answers `400` naming it; a table you may not read still answers `404` first.

- `filter` (and a ratio's `numerator`, `denominator`): 8,192 characters, 100 conditions at every depth, groups 3 levels below the top `and` list, lists of 500 values, values of 1,000 characters.
- `filterByFormula`: 8,192 characters, 100 conditions, values of 1,000 characters. `aggregate`: 8,192 characters, 20 figures.
- `sort`: 10 fields. `groupBy`: 3 levels. `fields`: 200 names. Each names a field once.
- `labels`: 200 pairs. Every other parameter the list reads: 8,192 characters. `q`: 500 characters.
- In `POST /api/reads`, each query value: 8,192 characters.
- A live subscription's `fields` hold the same limit as the list's; its `filter` compares a value of at most 1,000 characters.
- A page size outside the range is checked after the read gate: a caller who may not read the table gets `404`, never `400`.

## Prove it live

On a table holding "Zinc Studio", `?q=zinx` still answers it with `total: 1`; `?q=` followed by 501 characters answers `400`.
