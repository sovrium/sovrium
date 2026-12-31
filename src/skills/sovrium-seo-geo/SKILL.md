---
name: sovrium-seo-geo
description: "Use when a Sovrium app's public pages need to be found, shared or cited: search engine optimisation, titles and meta descriptions, canonical URLs, redirects, hreflang and multilingual pages, sitemap.xml, robots.txt, noindex, structured data and JSON-LD, Open Graph and social share previews, llms.txt and markdown twins, AI crawlers, AI Overviews and generative engine optimisation (GEO), Core Web Vitals, or an SEO audit of a Sovrium site."
license: BSL-1.1
metadata:
  author: sovrium
  version: '2.0.0'
---

# Sovrium SEO and GEO

Audit the HTML a crawler receives, not the config. Say what search engines and platforms document, not what is merely repeated.

## With only the edit operations

No operation changes titles, meta tags, the sitemap or redirects. Say plainly you cannot change them here. Call only the tools you were given.

## In a terminal: the loop

1. For each important page, fetch it as a crawler does: `curl -s <url>`. Check `<title>`, the description, `rel="canonical"`, `hreflang`, `og:` tags and JSON-LD in that HTML.
2. Fetch `<base>/sitemap.xml`, `<base>/robots.txt` and `<base>/llms.txt`.
3. Edit the page's `meta` (and `redirects`, `languages`) in the config. Run `sovrium validate`.
4. Fetch the same pages again, once. Grade each page and give the smallest fix for each finding.

Manual, in a terminal: `sovrium docs pages-seo/seo-meta`, `sovrium docs pages-seo/seo-structured-data`, `sovrium docs pages-seo/seo-crawlers`.

## Rules

- Set `BASE_URL` to the public `https` origin. Without it, hreflang links may be left out entirely.
- Every page to be found sets an absolute `meta.canonical` to itself. Sovrium writes a canonical only when you set one.
- A unique title per page, the brand as a suffix (`Pricing — Acme`); a unique description per page; one `h1`.
- Google states no title or description length limit (about 60 and 155 characters is practice). The meta keywords tag has no effect.
- A moved page gets a `redirects` rule: 301 or 308 to stay moved.
- `noindex` keeps a page out of results; the page must stay crawlable. `robots.txt` hides nothing: private pages use `access` and answer 404.
- Google ignores sitemap `priority` and `changefreq`. Set `lastmod` only from a real change date.
- hreflang comes from `languages`. Each language version's canonical points to itself.
- JSON-LD only for content visible on the page. FAQPage (retired 2026) and HowTo earn no rich results.
- A share image is 1200 × 630, JPEG or PNG, never AVIF.
- Every image has `width`, `height` and `alt`.
- Google does not read `llms.txt`: a convenience for agents, not a ranking lever. Never promise AI citations.
- For AI citations, the edits worth making: cite sources and quote named people; give numbers with their source; write specific prose under clear headings.

## Report

Per page: a grade from A to F, then each finding with the file and line, the rule and the smallest fix. End with `Decisions to record: <title — touches>`, or `Decisions to record: none`.

## Not this skill

Page weight and caching: `sovrium-performance`. A page's layout and words: `sovrium-pages`.

## References

- [references/checklist.md](references/checklist.md): all 28 checks with sources, GEO evidence, what never to claim.
- [references/technical.md](references/technical.md): crawl, index, sitemap, robots.
- [references/structured-data.md](references/structured-data.md): read before adding JSON-LD.
- [references/social-previews.md](references/social-previews.md): Open Graph and share images.
- [references/geo.md](references/geo.md): read before promising anything about AI visibility.
- [references/crawlers.md](references/crawlers.md): AI bots and what each honours.
- [references/report-template.md](references/report-template.md): read before writing an audit.
- [references/copy-for-search.md](references/copy-for-search.md): writing for search.
- [references/seo-options.generated.md](references/seo-options.generated.md): every SEO option.
- [references/sources.md](references/sources.md): sources.
