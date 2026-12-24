# Exporting the Manual for a Website

> `sovrium docs --export <dir>` writes every article of this manual as Markdown files plus a navigation manifest, so a documentation site can build from the binary alone.

Use when the person asks: "put the Sovrium docs on our website", "build a docs site from the manual", "keep our documentation in step with the version we run".

```bash
sovrium docs --export content/docs/en          # write the manual as files
sovrium docs --export content/docs/en --force  # replace a previous export
```

## What it writes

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

## Constraints

- **A non-empty directory without `--force`.** Nothing is written. A missing directory is created; an empty one is accepted.
- **`--force` removes only what the previous export's `_nav.json` lists**, then writes the new set. Pages your site added beside them stay. With no manifest, it only overwrites the paths it writes.
- **No directory, or another output flag.** `--export` refuses to combine with an address, a subcommand, `--full`, `--list-sections`, `--section`, `--output` or `--format`, naming both.

## Prove it live

The command prints `Exported <n> article(s) and _nav.json to <dir>.`; `_nav.json` opens with `"format": "sovrium-docs-export"` and the `engine` version you ran, and each article it lists is a file beside it. Two exports from one binary are byte-identical, so you can pin a version and treat any diff as a real change.
