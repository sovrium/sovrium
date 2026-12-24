# Searching the Manual

> `sovrium docs search` takes a person's request in their own words and answers with the manual pages that cover it, so an agent reads only the article it needs.

Use when the person asks: "find the page that explains a feature", "how do I remind clients who have not paid?", "where does the manual talk about this?".

## Operation

No operation ships for this: the person's AI runs, in any folder:

```bash
sovrium docs search overdue invoices   # the pages that answer this request
sovrium docs <section>/<slug>          # then read the one article it names
```

## How a request is read

- Words match in any order and in any form: `invoices` finds `invoice`.
- A word the manual never uses, one letter off a word it does, is read as that word, and the answer opens with `Did you mean "…"?` (`didYouMean` in JSON). A page found through a guessed word must also be about every other word of the request, in its title, keywords, description or the requests it answers. A page that only mentions those other words in passing is not offered, so a guess never turns a request the manual does not cover into a page.
- A quoted phrase is searched as typed.
- A use case comes before the reference articles for a request in plain words. An option path or name (`llms.full`, `allowDestructive`) lists the article that documents it first.

## Constraints

- A request nothing covers exits 1 with `Nothing in the manual covers "<request>".` The manual is written in English: search again with the request's English words.
- An answer is at most 4 KB.

## Pointing an agent at it

`sovrium init` puts this in the project's `AGENTS.md`:

```markdown
The manual ships in the binary: `sovrium docs search <words>` finds an article, `sovrium docs config <path>` looks one option up.

Where sources disagree, the binary wins: `sovrium docs` and `sovrium schema` describe the version you run, the website the latest release.
```

A loop for authoring a config with an agent:

1. Give it only the context it needs. `sovrium docs search <topic>`, then `sovrium docs <section>/<slug>`. Keep `--full` for a tool that needs everything at once: it crowds a context window.
2. Author in TypeScript. Run `sovrium types` once, and check `app.ts` with `satisfies AppConfig`.
3. Validate before running. `sovrium validate app.ts` exits 1 on any error.
4. Iterate against the running app. `sovrium dev app.ts` reloads on save.

When this manual and `sovrium schema` disagree, the schema wins.

## Prove it live

`sovrium docs search overdue invoices` lists pages whose titles match the request; `sovrium docs search zzqx` exits 1 with `Nothing in the manual covers "zzqx".`
