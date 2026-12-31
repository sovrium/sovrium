# Building a Static Site

> Write an app's pages as a static site for any static host with `sovrium build`, with its sitemap, one directory per language, and the stylesheet a production server reuses.

Use when the person asks: "put my site on GitHub Pages", "export the website as HTML files", "host the site without a server", "generate the sitemap for my blog".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ SOVRIUM_DEPLOYMENT=github-pages sovrium build app.yaml
$ SOVRIUM_OUTPUT_DIR=./out SOVRIUM_BASE_URL=https://example.com SOVRIUM_GENERATE_SITEMAP=true SOVRIUM_GENERATE_ROBOTS=true sovrium build app.yaml
```

`Usage: sovrium build [config] [options]`. It writes to `SOVRIUM_OUTPUT_DIR`, or `dist/` beside the config. Options are `SOVRIUM_` environment variables. Every script a page loads, and the interactive components it uses, are written beside the pages; development tooling is not.

It also writes the stylesheet to `output.css` in the data directory (or `SOVRIUM_CSS_FILE`), stamped with the engine version and design, so a production `sovrium start` serves it instead of compiling.

## Constraints

- A stylesheet stamped for another version or design is ignored with a warning.
- Sitemap: with `SOVRIUM_GENERATE_SITEMAP=true`, the build reads `DATABASE_URL` for each collection's public records, lists them as the server's `/sitemap.xml` does, and writes each record's page (`blog/pricing-change.html`). Past 5 000 addresses it splits into `sitemap-1.xml`… with an index. The listing rules are in **SEO & Crawlers**.
- Languages: an app with `languages` is written one directory per language: `/about` becomes `en/about.html` and `fr/about.html`; `/fr/pricing` only `fr/pricing.html`; `{ en: /manifesto, fr: /manifeste }` becomes `en/manifesto.html` and `fr/manifeste.html`. `SOVRIUM_LANGUAGES` can name fewer. The root `index.html` is the default language's home.
- An app with one language: the sitemap lists each page once, at its unprefixed address; the build writes the page there and under its `/{lang}` alias.
- Absolute addresses start with `SOVRIUM_BASE_URL`, then `SOVRIUM_BASE_PATH` if set: `https://acme.example` with `/docs` gives `https://acme.example/docs/…`, never the path twice.

## Prove it live

`dist/index.html` exists and opens in a browser; with the sitemap on, `dist/sitemap.xml` lists every page under `SOVRIUM_BASE_URL`.
