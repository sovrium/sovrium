# Page Languages and Drafts

> Publish a page in only some of the app's languages, keep the others as drafts, and review drafts before they go live.

Use when the person asks: "the German version of the about page isn't ready yet", "only publish this page in English", "hide the French page until it's translated", "preview the drafts before publishing".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: en
  supported:
    [{ code: en, locale: en-US, label: English }, { code: fr, locale: fr-FR, label: Français }]
pages:
  - name: about
    path: /about
    languages: [en] # published in English only; French is a draft
    components: [{ type: text, element: h1, content: About us }]
```

## Constraints

- Without `languages`, a page is published in every language of the app.
- A language left out is a draft: it answers `404` and leaves the sitemap, `hreflang`, the language switcher, `llms.txt` and `sovrium build`.
- Refused at load, naming the page: `languages` in an app with no languages, an undeclared language, a list without the default language, an empty list, or a language listed twice.
- No redirect reaches or leaves a draft address. With `path: { en: /about, fr: /a-propos, de: /ueber-uns }` and `languages: [en, fr]`, `/fr/about` still redirects to `/fr/a-propos`; `/de/about` answers `404`.
- A collection page's `languages` apply to every record page it draws.
- To review drafts, start a copy of the app that is not the published site with the environment variable `PAGES_PREVIEW_DRAFT_LANGUAGES=true` (**Environment Variables: Framing, Public Dev and Draft Languages**): drafts are served there, marked not to be indexed. An operation never sets it.

## Prove it live

`/about` answers `200` and `/fr/about` answers `404`; `/sitemap.xml` lists only the English address.
