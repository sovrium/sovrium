# Reading the Manual Offline

> `sovrium docs` prints this manual out of the binary (offline, with no config file, no database and no network), so what you read describes the engine you are actually running.

Use when the person asks: "what can Sovrium do?", "is there documentation offline?", "give my AI the manual", "what does this option do?".

## Operation

No operation ships for this: the person's AI runs, in any folder. Markdown is the default; `--format json` is for tooling.

```bash
sovrium docs                                  # the table of contents
sovrium docs app-schema                       # a whole section
sovrium docs app-schema/llms-txt              # one article
sovrium docs search overdue invoices          # find the page that answers a request
sovrium docs config llms.full                 # look one option up
sovrium docs env DATABASE_URL                 # one environment variable
sovrium docs cli migrate                      # one command
sovrium docs admin /records                   # which console page a route serves
sovrium docs --list-sections                  # the section slugs, and how many articles each holds
sovrium docs --section tables --full          # one section in full, repeatable
sovrium docs --full                           # the whole manual, for a context window
sovrium docs --full --format llms --output llms-full.txt
sovrium docs --export content/docs/en         # every article, as files a docs site can build
```

How search reads a request, and how to point an agent at the manual, is **Searching the Manual**. Writing every article as files for a website is **Exporting the Manual for a Website**.

## Addresses

- An article answers to `<section>/<slug>` or to its slug alone (`sovrium docs llms-txt`), since slugs are unique.
- An address saved against an earlier release keeps working after its article moves; `--format json` reports where it lives now.
- A first argument is read as one of the lookups `search`, `config`, `env`, `cli` and `admin` before it is read as a section. So `sovrium docs admin` and `sovrium docs search` ask for a page or a query and exit non-zero. Reach those two sections with `sovrium docs --section admin` and `sovrium docs --section search`.

## What an article is made of

- The prose sits beside the code it describes, so it always describes the version you run.
- Option tables are expanded from the schema's own annotations when you read them, so they cannot fall behind.
- The `Behaviour` block lists the acceptance criteria of the user stories an article documents, leaving out criteria whose test is still a placeholder.
- `--full` is a pure function of the binary: two runs give identical bytes.

## Constraints

Each refusal exits non-zero and names what it could not find and where the full list is.

- An unknown `--format`: refused. The message names the accepted values.
- A `--lang` other than `en`: refused. The in-binary manual is English.
- An unknown section, article, option path, environment variable, command or console page: refused.
- To publish documentation about your own app, such as `llms.txt`, see the `llms` key in the App Schema section.

## Prove it live

`sovrium docs --list-sections` prints each section slug with its article count, and `sovrium docs cli-tools/docs` prints this article.
