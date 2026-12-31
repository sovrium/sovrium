# AI Crawler Policy

> **Feature Area**: Pages - Sitemap Generation & SEO Infrastructure - Crawl Policy
> **Implementation**: `src/application/use-cases/server/static-content-generators.ts` (`generateRobotsContent`), served by `src/presentation/api/pages/seo-routes.ts`
> **E2E Specs**: `specs/pages/robots-ai-crawlers.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

AI crawlers identify themselves with their own tokens, and they do two different jobs:

- **Retrieval** — fetching a page to answer a question a person asked, and usually citing it: `OAI-SearchBot` (ChatGPT search), `Claude-SearchBot` (Claude), `PerplexityBot` (Perplexity), `Meta-WebIndexer` (Meta AI). Blocking them removes the site from those answers.
- **Training** — collecting text to train a model: `GPTBot` (OpenAI), `ClaudeBot` (Anthropic), `Meta-ExternalAgent` (Meta), `CCBot` (Common Crawl, reused by many labs) and `Bytespider` (ByteDance), plus two tokens that govern training use of pages another crawler already fetches, `Google-Extended` (Gemini) and `Applebot-Extended` (Apple Intelligence). Blocking them has no effect on search.

A site that wants to be found and cited by assistants, but not used as training data, needs different rules for the two groups. `robots.txt` is a request, not an access control: well-behaved crawlers honour it and nothing enforces it. `Content-Signal` is an advisory line, proposed by Cloudflare and under discussion at the IETF, that states the same preference in words (`search`, `ai-input`, `ai-train`); no crawler is known to be bound by it.

---

## US-PAGES-ROBOTS-AI-CRAWLERS: AI Crawler Policy

**As a** developer publishing a public site,
**I want to** have `/robots.txt` allow AI assistants to read my pages for answers while asking training crawlers to stay away,
**so that** my content is cited by assistants without being collected to train models.

### The policy (fixed, no option)

```text
User-agent: OAI-SearchBot
User-agent: Claude-SearchBot
User-agent: PerplexityBot
User-agent: Meta-WebIndexer
Allow: /

User-agent: GPTBot
User-agent: ClaudeBot
User-agent: Google-Extended
User-agent: Applebot-Extended
User-agent: Meta-ExternalAgent
User-agent: CCBot
User-agent: Bytespider
Disallow: /

User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=no
Allow: /

Sitemap: https://example.com/sitemap.xml
```

The `User-agent: *` group and its `Disallow` lines for `/_` paths cover search engines and every crawler not named above.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                              | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ROBOTS-AI-001                 | `/robots.txt` contains one group naming `OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot` and `Meta-WebIndexer` whose only rule is `Allow: /`                                       | ✅     |
| APP-PAGES-ROBOTS-AI-002                 | `/robots.txt` contains one group naming `GPTBot`, `ClaudeBot`, `Google-Extended`, `Applebot-Extended`, `Meta-ExternalAgent`, `CCBot` and `Bytespider` whose only rule is `Disallow: /` | ✅     |
| APP-PAGES-ROBOTS-AI-003                 | The `User-agent: *` group carries `Content-Signal: search=yes, ai-input=yes, ai-train=no` and still allows `/`                                                                         | ✅     |
| APP-PAGES-ROBOTS-AI-004                 | The `User-agent: *` group keeps its `Disallow` line for a page whose path starts with `/_`, and the file still ends with the absolute `Sitemap:` line                                  | ✅     |
| APP-PAGES-ROBOTS-AI-005                 | `sovrium build` with `SOVRIUM_GENERATE_ROBOTS=true` writes the same crawler groups into `robots.txt`                                                                                   | ✅     |
| APP-PAGES-ROBOTS-AI-CRAWLERS-REGRESSION | Assistants may read the site, training crawlers are asked to stay away, and search is untouched                                                                                        | ✅     |

### Implementation References

- **Generator**: `generateRobotsContent` in `src/application/use-cases/server/static-content-generators.ts`, shared by the live `/robots.txt` route and `sovrium build`
- **Token list**: a single constant beside the generator

---

## Coverage Summary

| User Story                  | Title             | Spec Count | Status   |
| --------------------------- | ----------------- | ---------- | -------- |
| US-PAGES-ROBOTS-AI-CRAWLERS | AI Crawler Policy | 6          | Complete |
