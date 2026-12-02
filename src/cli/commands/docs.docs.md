# Reading the Manual Offline

> `sovrium docs` prints this manual out of the binary (offline, with no config file, no database and no network), so what you read describes the engine you are actually running.

The manual ships inside the binary, so it always describes the version you run. Markdown is the default; `--format json` is for tooling.

```bash
sovrium docs                                  # the table of contents
sovrium docs app-schema                       # a whole section
sovrium docs app-schema/llms-txt              # one article
sovrium docs search llms                      # find the article that covers a topic
sovrium docs config llms.full                 # look one option up
sovrium docs env DATABASE_URL                 # one environment variable
sovrium docs cli migrate                      # one command
sovrium docs admin /records                   # which console page a route serves
sovrium docs --list-sections                  # the section slugs, and how many articles each holds
sovrium docs --section tables --full          # one section in full, repeatable
sovrium docs --full                           # the whole manual, for a context window
sovrium docs --full --format llms --output llms-full.txt
sovrium docs --export content/docs/en         # every article, as files a docs site can build
sovrium docs --export content/docs/en --force # replace a previous export
```

`--full` is a pure function of the binary: two runs give identical bytes.

## Addresses

An article answers to `<section>/<slug>` or to its slug alone (`sovrium docs llms-txt`), since slugs are unique. An address saved against an earlier release keeps working after its article moves; `--format json` reports where it lives now.

A first argument is read as one of the lookups `search`, `config`, `env`, `cli` and `admin` before it is read as a section. So `sovrium docs admin` and `sovrium docs search` ask for a page or a query and exit non-zero. Reach those two sections with the flag:

```bash
sovrium docs --section admin
sovrium docs --section search
```

## What an article is made of

The prose sits beside the code it describes. Option tables are expanded from the schema's own annotations when you read them, so they cannot fall behind. The `Behaviour` block lists the acceptance criteria of the user stories an article documents, leaving out criteria whose test is still a placeholder.

:::details When `docs` refuses

Each refusal exits non-zero and names what it could not find and where the full list is.

- **An unknown `--format`.** The message names the accepted values.
- **A `--lang` other than `en`.** The in-binary manual is English.
- **An unknown section, article, option path, environment variable, command or console page.**

:::

## Exporting for a documentation site

```bash
sovrium docs --export content/docs/en
```

`--export <dir>` writes the whole manual as files a docs site can build from, with no source tree and no network:

- **One file per article**, `<dir>/<slug>.md`: a frontmatter block (`title`, `description`, `keywords`, `section`, `order`, `sidebarLabel`), then the body `sovrium docs <section>/<slug>` prints. Links a website cannot follow become plain words.
- **One manifest**, `<dir>/_nav.json`, with what a sidebar needs:

  ```json
  {
    "format": "sovrium-docs-export",
    "schemaVersion": 1,
    "engine": "<sovrium --version>",
    "lang": "en",
    "tabs": ["…"],
    "sections": [
      {
        "slug": "app-schema",
        "title": "App Schema",
        "tab": "platform",
        "order": 9000,
        "articles": [
          {
            "slug": "llms-txt",
            "title": "Publish llms.txt",
            "sidebarLabel": "Publish llms.txt",
            "order": 9060,
            "file": "llms-txt.md"
          }
        ]
      }
    ],
    "files": ["…"]
  }
  ```

  Sections and articles are in reading order, `tabs` in first-appearance order, and `files` lists every other file written, sorted. Labels, icons and landing paths are your site's to add.

Two exports from one binary are byte-identical, so you can pin a version and treat any diff as a real change.

:::details When `--export` refuses, and what `--force` replaces

- **A non-empty directory without `--force`.** Nothing is written. A missing directory is created; an empty one is accepted.
- **`--force` removes only what the previous export's `_nav.json` lists**, then writes the new set. Pages your site added beside them stay. With no manifest, it only overwrites the paths it writes.
- **No directory, or another output flag.** `--export` refuses to combine with an address, a subcommand, `--full`, `--list-sections`, `--section`, `--output` or `--format`, naming both.

:::

## Pointing an agent at it

`sovrium init` puts this in the project's `CLAUDE.md`:

```markdown
The complete manual ships in the `sovrium` binary. Do not search the web.
Run `sovrium docs search <topic>`, then `sovrium docs config <path>`.
The docs describe THIS binary: check `sovrium --version`.
```

A loop for authoring a config with an agent:

1. **Give it only the context it needs.** `sovrium docs search <topic>`, then `sovrium docs <section>/<slug>`. Keep `--full` for a tool that needs everything at once: it crowds a context window.
2. **Author in TypeScript.** Run `sovrium types` once, and check `app.ts` with `satisfies AppConfig`.
3. **Validate before running.** `sovrium validate app.ts` exits 1 on any error.
4. **Iterate against the running app.** `sovrium start app.ts --watch` reloads on save.

When this manual and `sovrium schema` disagree, the schema wins.

To publish documentation about your own app, such as `llms.txt`, see the `llms` key in the App Schema section.
