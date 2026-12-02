# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small company whose website is its front door: the people who write posts and answer the messages behind the sign-in, and the visitors, who never need an account.

## Product Purpose

A studio website whose blog, team and case studies are tables, with a contact form.

Kestrel & Finch: a fictional product design studio in Lyon and Leeds. Its public site has a
home page, a blog with one page per post, a team page, case studies with one page each, and a
contact form. The posts, the team and the case studies are tables, so a page lists them and a
record is a page. Behind a sign-in, the team writes and publishes posts, keeps the team and
the case studies current, and answers the contact messages.

## Capabilities and Constraints

- **Tables** (6): team, tags, posts (Draft → Scheduled → Published; a row-level rule shows
  visitors the Published ones only, the team every one), case_studies, services, messages
- **Pages** (22): home (`/`), work (`/work`, `/work/:slug`), services, blog (`/blog`, six
  posts a page), post (`/blog/:slug`, feed at `/feed.xml`), search, team, contact, how we work
  (`/process`, markdown in `content/process/`), privacy, a password-protected client preview,
  not-found, sign-in, two-step, and behind the sign-in posts, case studies, services, team,
  messages, assistant and your account (`/admin/*`)
- **Forms** (1): contact (public, honeypot, an optional PDF brief), on `/contact` and at `/forms/contact`
- **Automations** (9): publish-scheduled (every hour), date-published-post (a post put live
  by hand takes today's date), show-in-french (a post with its French title and summary
  written is listed in French), notify-new-message and confirm-to-visitor (emails),
  send-message-to-crm and announce-published-post (outbound webhooks, off until their address
  is set), draft-summary (the AI button on a post), translate-on-publish (its French summary)
- **Agents** (1): site-help, the team's assistant, answering from the Sovrium manual and the content
- **Library blocks**: the hero, the closing call to action, the not-found page and the
  two-step code page, plus a table toolbar per table, all under `library/block/`
- **Singletons**: auth (sign-up closed, roles admin and editor, two-step sign-in, API keys,
  company sign-in and SCIM), design (one accent), languages (English, French), consent,
  analytics, redirects, llms
- **Static assets**: `public/` (served at the site root: the sharing card)

Every page, table and automation of kestrel-finch is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named kestrel-finch. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
