# Worked examples

Pages of this manual rewritten to the AI contract (`reference-prose.md` §2 and §2a), one per
kind, each with its `Docs Readability --explain` numbers before and after. Loaded on demand by
the `writing-sovrium-docs` skill.

<!-- Shape: repo-toolchain-architect. Prose: product-specs-architect, from the pilot section
     (`fields`). One `##` per example, in this order, each holding: the address, the numbers
     before and after, the old opening, the new article in full (or its first three parts for a
     long one), and one line per decision the decision table drove. -->

## A fragment

<!-- SLOT (product-specs-architect): one feature fragment from the pilot. -->

## A cross-cutting article

<!-- SLOT (product-specs-architect): one guide or get-started article. -->

## A use case

Address: `use-cases-automations/overdue-invoice-reminder` (from the phrase "send a reminder email when an
invoice is overdue", which returned nothing from `sovrium docs search` before it existed).

Numbers: first draft 2,684 B (over the 2,048 B target, largest section 1,231 B); final 2,045 B,
largest section 1,140 B, example yes, intent line yes.

The first three parts as published:

```markdown
# Overdue invoice reminder

> Every weekday morning, email each client whose invoice is past due and unpaid.

Use when the person asks: "send a reminder email when an invoice is overdue", "chase late payers".

## What it means

An invoice is a record of `invoices`. Overdue: `status` is `Sent` and `due_on` is past. A daily automation emails each one's `client_email`.
```

Decisions:

- The `required: true` flags were cut from the fence: they are not what the request is about.
- Engine features kept titles only (`**Record Actions**: list with a filter`), no addresses.
- A third intent phrasing and a third correction were cut to reach the target; the fence was not.
- Prove it live names the command actually run, `sovrium automations test … --input run.json`,
  which printed one email for the one overdue, unpaid invoice of three.

## An annotation

<!-- SLOT (product-specs-architect): one option's description before and after. -->
