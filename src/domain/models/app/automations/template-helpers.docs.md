# Template Helpers

> Every helper you can call inside `{{ }}`, with its arguments and an example: text, numbers, dates, lists, logic, encoding and types.

Use when the person asks: "put the name in capitals in the email", "cut the description to 100 characters", "make a slug from the title", "say 1 item or 3 items".

## Operation

No operation ships for this yet: write the helper in the step's text.

## Config

```yaml
automations:
  - name: order-confirmation
    trigger: { type: webhook, method: POST }
    actions:
      - name: confirm
        type: email
        operator: send
        props:
          to: '{{trigger.data.body.email}}'
          subject: 'Order {{uppercase trigger.data.body.ref}}'
          body: '{{trigger.data.body.count}} {{pluralize trigger.data.body.count "item"}}: {{truncate trigger.data.body.note 100 "…"}}'
```

## Constraints on calling

- The same helpers work in an action prop, an email body and a document template. Document-only helpers (`pageBreak`, `image`, `qrcode`, `t`): **Document Template Helpers**. Encoding for HTML, URLs, JSON: **Template Escaping**. Other families: **Number and Type Helpers**, **Date Helpers**, **List and Extraction Helpers**, **Logic and Encoding Helpers**.
- Forms: `{{uppercase trigger.data.name}}`; literals `{{truncate body 100 "…"}}`; nested `{{slugify (lowercase title)}}`; named `{{qrcode code size=180 ecc="H"}}`; in a block `{{#each (chunk labels 3)}}…{{/each}}`; as a test `{{#if (gt total 100)}}…{{else}}…{{/if}}`.
- An argument is a path (`trigger.data.name`, `this.city`, `@index`), a quoted string, a number, `true`/`false`, or a call in parentheses. `{{#each}}`, `{{#if}}`/`{{else}}`, `{{#unless}}`, `{{#with}}` and `{{lookup}}` are always there; `{{if cond "yes" "no"}}` works inline.
- A path resolving to nothing renders empty. `{{now}}` and `{{today}}` passed to a helper need parentheses (`{{formatDate (now) "yyyy-MM-dd"}}`); bare, they render empty.
- A misspelt helper in an action prop leaves the whole prop as written, braces included; in a document or email template it fails the step, naming it. A bare `{{totl}}` renders empty everywhere.

## Constraints on text helpers

- `uppercase v` / `lowercase v`: `{{uppercase "ada"}}` → `ADA`. `capitalize v`: each word, spacing kept. `titleCase v`: each word, separators to one space (`order_status-code` → `Order Status Code`). `sentenceCase v`: `hello WORLD` → `Hello world`.
- `camelCase` / `pascalCase` (`first name` → `firstName`); `snakeCase` / `kebabCase` (`First Name` → `first_name`); `slugify` (`Hello, World!` → `hello-world`).
- `trim` / `trimStart` / `trimEnd`. `replace v search [with]` replaces every occurrence (alias `replaceAll`). `truncate v n [suffix]` appends `suffix` only when it cut.
- `padStart v n [fill]` / `padEnd`: up to `n` characters (at most 10,000), space by default (`{{padStart 42 6 "0"}}` → `000042`). `repeat v n`: at most 10,000.
- `split v separator` (a list); `substring v start end` (`{{substring "2026-10-08" 0 4}}` → `2026`); `concat a b …`.
- `length v` (alias `count`): characters, items or keys. `wordCount v`: an empty text has none.
- `contains v needle` (alias `includes`): in a text or list. `startsWith` / `endsWith`.
- `reverse v`: text backwards, emoji whole (a list: `reverseArray`). `stripHtml v`: the text without tags. `escapeHtml` / `unescapeHtml`: `& < > " '`.
- `pluralize count singular [plural]`: `singular` when `count` is 1, else `plural` (`singular` + `s` by default).

## Prove it live

`sovrium automations test order-confirmation --input run.json`, with `{ "trigger": { "body": { "email": "ada@riverside.example", "ref": "a12", "count": 3, "note": "Blue" } } }` (the `trigger` object becomes `trigger.data`), sends `Order A12` with `3 items: Blue`.
