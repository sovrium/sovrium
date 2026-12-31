# Layer-Based Architecture in Sovrium

> **Note**: This is part 13 of the split documentation. See navigation links below.

> **The tree below is GENERATED.** Everything between the `generated:begin directory-tree`
> markers is rendered by `scripts/build/generate-file-structure-doc.ts` from the directories
> that hold files, with the one-line purposes read from `DIRECTORY_POLICY` in
> `eslint/layout-policy.ts` — the same table ESLint and `Layout Drift` read. `File Structure
Doc Drift` (inside `bun run quality`) byte-compares it. Do not hand-edit it; run
> `bun run scripts/build/generate-file-structure-doc.ts`.
>
> **Where a NEW file goes is not decided here.** That is [ADR-034](../decisions/034-placement-architecture-one-derivable-home-per-file.md)
> and its rulebook `.claude/rules/layout.md`, which loads automatically under `src/**`,
> `scripts/**` and `eslint/**`. This document shows the tree that law produced; the rulebook
> is the law. ADR-002 and ADR-004 are superseded by ADR-034.
>
> This page carried a hand-written snapshot dated 2026-02-27 until the last wave of the
> layout programme. By the time it was replaced it showed three directories that had not
> existed for months and omitted several that did — which is the defect the generator
> removes, not a lapse in care: a stale map is not a type error, not a broken link, and not a
> lint finding.

## File structure

One line per directory that holds a file. Indentation is depth. A `#` comment is the purpose
of the files this directory holds DIRECTLY, taken from the most specific `DIRECTORY_POLICY`
row that claims it — so `src/` reads "the Live composition root, and nothing else" because
`src/index.ts` is the only file at that level. No comment means either that no policy row is
specific to the directory, or that its parent already shows the same sentence.

Directories are derived from FILES rather than from `find`: `git mv` leaves an emptied
directory behind on disk, so a tree keyed on the filesystem would differ between the machine
that ran a move and a fresh clone of the result.

<!-- generated:begin directory-tree -->

```text
scripts/
  baselines/                                            # every committed baseline and manifest a gate reads or writes
    config-corpus/
      0.30/
      0.31/
      0.32/
      0.33/
      0.34/
      0.35/
      0.36/
      0.37/
      0.38/
      0.39/
      0.40/
      0.41/
      0.42/
      0.43/
      0.44/
      0.45/
      0.46/
      0.47/
      0.48/
        skills/
          weekly-review/
      0.49/
        skills/
          weekly-review/
      0.51/
        skills/
          weekly-review/
      0.52/
        skills/
          weekly-review/
      0.53/
        skills/
          weekly-review/
        templates/
    design-system-adapters/
      airtable-interfaces/
        2026-10-19/
      claude-design/
      claude-design-canvas/
        0.2.47/
        0.2.47/
      dtcg/
        2025.10/
          import-contract/
      figma-dtcg/
        2026-10-17/
      figma-plugin/
        1.143.0/
          reference/
      notion/
        2026-10-19/
      penpot/
        2.18.3/
          reference/
      retool/
        classic-2026-10-19/
      style-dictionary/
        5.7.0/
          export-sample-dtcg/
          export-sample-dtcg-docs/
            tokens/
          export-sample-legacy/
          import-contract/
          reference/
      tokens-studio/
        2.13.0/
          import-contract/
      webflow/
        2.2.2/
          reference/
            typings/
    import-sources/
      airtable/
        2026-10-19/
          samples/
      baserow/
        2.4.1/
          reference/
          samples/
            export-zip/
            export-zip-real/
      csv-xlsx/
        2026-10-19/
          samples/
            xlsx/
              xl/
                _rels/
                worksheets/
      fillout/
        2026-10-19/
          samples/
      google-forms/
        v1-2026-10-19/
          samples/
      google-sheets/
        v4-2026-10-19/
          samples/
      jotform/
        2026-10-19/
          samples/
      make/
        2026-10-19/
          reference/
          samples/
      microsoft-forms/
        2026-10-19/
          samples/
      n8n/
        api-v1-2026-10-19/
          samples/
      notion/
      notion-automations/
        2026-10-19/
          samples/
        2025-09-03/
          samples/
      retool-database/
        2026-10-19/
          samples/
      retool-workflows/
        2026-10-19/
          samples/
      tally/
        2026-10-19/
          reference/
          samples/
      typeform/
        2026-10-19/
          samples/
      webflow/
      webflow-cms/
        v2-2026-10-19/
          samples/
        2026-10-19/
          samples/
      zapier/
      zapier-tables/
        2026-10-19/
          samples/
        2026-10-19/
          samples/
      zite/
        2026-10-20/
          samples/
    shadcn-registry/
      colors/
      new-york/
      new-york-v4/
  build/                                                # artifact producers invoked by package.json or CI
    homebrew/
    scoop/
    template-sources/                                   # the sources `generate-templates.ts` composes into `src/templates/`: catalogue, archetype trees, overlays — DATA, never code
      archetypes/
        automations/
          tree/
            config/
              pages/
            public/
            seed/
        forms/
          tree/
            config/
              pages/
            public/
            seed/
        tables-base/
          tree/
            config/
              pages/
            public/
            seed/
      overlays/
        automations/
          tree/
            config/
              agents/
              automations/
              buckets/
              connections/
              forms/
              pages/
              tables/
            library/
              block/
            seed/
        backend/
          tree/
            config/
              agents/
              automations/
              buckets/
              connections/
              pages/
              tables/
            import/
            library/
              block/
            public/
            seed/
        client-intake/
          tree/
            config/
              agents/
              automations/
              buckets/
              forms/
              pages/
              signatures/
              tables/
            library/
              block/
            public/
            seed/
              assets/
        crm/
          tree/
            config/
              automations/
              components/
              forms/
              pages/
              tables/
            library/
              block/
            public/
            seed/
            seed-fr/
        equipment-loans/
          tree/
            config/
              agents/
              automations/
              buckets/
              connections/
              forms/
              pages/
              tables/
            library/
              block/
            seed/
        expenses/
          tree/
            config/
              agents/
              automations/
              buckets/
              forms/
              pages/
              tables/
            import/
            library/
              block/
            seed/
        hiring/
          tree/
            config/
              automations/
              buckets/
              forms/
              pages/
              tables/
            library/
              block/
            public/
              drinks/
              media/
              share/
            seed/
        inventory/
          tree/
            config/
              automations/
              buckets/
              forms/
              pages/
              tables/
            library/
              block/
            seed/
        invoicing/
          tree/
            config/
              automations/
              buckets/
              components/
              forms/
              pages/
              tables/
            public/
            seed/
            seed-fr/
              assets/
              assets/
            templates/
        order-management/
          tree/
            config/
              agents/
              automations/
              buckets/
              connections/
              forms/
              pages/
              tables/
            knowledge/
            library/
              block/
            public/
            seed/
            tests/
        projects/
          tree/
            config/
              agents/
              automations/
              components/
              forms/
              pages/
              tables/
            knowledge/
            library/
              block/
            public/
            seed/
            skills/
              weekly-review/
        prospecting/
          tree/
            config/
              automations/
              components/
              forms/
              pages/
              tables/
            public/
            seed/
            seed-fr/
        registrations/
          tree/
            config/
              agents/
              automations/
              buckets/
              forms/
              pages/
              tables/
            library/
              block/
            public/
            seed/
        social-media/
          tree/
            config/
              automations/
              components/
              forms/
              pages/
              tables/
            public/
            seed/
            seed-fr/
              assets/
              assets/
            templates/
        staff-requests/
          tree/
            config/
              agents/
              automations/
              forms/
              pages/
              tables/
            library/
              block/
            public/
              media/
            seed/
        survey/
          tree/
            config/
              agents/
              automations/
              buckets/
              forms/
              pages/
              tables/
            library/
              block/
            public/
              fonts/
              settings/
              share/
              survey/
            seed/
        website/
          tree/
            config/
              agents/
              automations/
              buckets/
              forms/
              pages/
              tables/
            content/
              process/
                en/
                fr/
            library/
              block/
            public/
            seed/
              assets/
  dev/                                                  # commands a developer runs by hand
  drift/                                                # the checks `check-drift.ts` registers; basenames ARE the gate names
  harness/                                              # measurement tools that gate nothing
    console-capture/
      behaviour/
        kitchen-sink/
          config/
            agents/
            automations/
            components/
            forms/
            pages/
            tables/
          content/
            notes/
          public/
          seed/
            assets/
          templates/
        parity/
          config/
            agents/
            automations/
            components/
            forms/
            pages/
            tables/
          public/
          seed/
            assets/
            imports/
          templates/
            email/
            samples/
      round-trip/
        migrate-fixture/
          source/
    model-evals/
      scenarios/
    perf-check/
    soak/
  hooks/                                                # Claude Code PreToolUse hooks; stdout is a protocol
  lib/                                                  # imported by ≥2 scripts, run directly by none
    agent-instructions/
    console-prototype/
    drift/
      config-compatibility-probes/
    effect/
  library/
    sources/
      brevo/
      lemlist/
      lucca/
      mistral/
      stripe/
      whatsapp/
  progress/                                             # the Tier-2 content pipeline
  quality/                                              # the steps `check-quality.ts` runs, and the orchestrator itself
  release/                                              # the release path
  test/                                                 # test-runner plug-ins: the bun test preload and the Playwright live reporter
src/                                                    # the Live composition root, and nothing else
  admin/
    assets/                                             # media the console config references; AVIF per the ecoconception R1 rule
      samples/
    config/                                             # the operator console as declarative config — one file per page or page group
      components/
      i18n/
      pages/
        data/
        design-system/
        developers/
    design/
  application/
    errors/                                             # tagged application errors
    ports/
      contracts/                                        # port declarations: repositories, services, contracts
      repositories/                                     # port declarations: repositories, services, contracts
        admin/
        agents/
        ai/
        analytics/
        auth/
        automations/
        buckets/
        connections/
        design/
        forms/
        links/
        mcp/
        seed/
        signatures/
        tables/
      services/                                         # port declarations: repositories, services, contracts
    use-cases/
      activity/                                         # Effect programs orchestrating ports; no loose files at the root
      admin/                                            # Effect programs orchestrating ports; no loose files at the root
        config/
      agents/                                           # Effect programs orchestrating ports; no loose files at the root
        chat-turn/
      ai/                                               # Effect programs orchestrating ports; no loose files at the root
      analytics/                                        # Effect programs orchestrating ports; no loose files at the root
      auth/                                             # Effect programs orchestrating ports; no loose files at the root
      automations/                                      # Effect programs orchestrating ports; no loose files at the root
        action-handlers/
          browser/
          computer/
          connection/
          document/
          file/
          pdf/
          record/
          ssh/
          transfer/
        ooxml/
        run/
      buckets/                                          # Effect programs orchestrating ports; no loose files at the root
      config/                                           # Effect programs orchestrating ports; no loose files at the root
      connections/                                      # Effect programs orchestrating ports; no loose files at the root
      design/                                           # Effect programs orchestrating ports; no loose files at the root
      forms/                                            # Effect programs orchestrating ports; no loose files at the root
      links/                                            # Effect programs orchestrating ports; no loose files at the root
      mcp/                                              # Effect programs orchestrating ports; no loose files at the root
      pages/                                            # Effect programs orchestrating ports; no loose files at the root
      search/                                           # Effect programs orchestrating ports; no loose files at the root
      seed/                                             # Effect programs orchestrating ports; no loose files at the root
      server/                                           # Effect programs orchestrating ports; no loose files at the root
      signatures/                                       # Effect programs orchestrating ports; no loose files at the root
      tables/                                           # Effect programs orchestrating ports; no loose files at the root
        import/
        permissions/
        read-models/
  cli/
    commands/                                           # one file per argv verb
      client/                                           # a verb's private helpers; the verb's entry stays at `commands/<verb>.ts`
      design-system/                                    # a verb's private helpers; the verb's entry stays at `commands/<verb>.ts`
      import/                                           # a verb's private helpers; the verb's entry stays at `commands/<verb>.ts`
      init/                                             # a verb's private helpers; the verb's entry stays at `commands/<verb>.ts`
      library/                                          # a verb's private helpers; the verb's entry stays at `commands/<verb>.ts`
      organizations/                                    # a verb's private helpers; the verb's entry stays at `commands/<verb>.ts`
      seed/                                             # a verb's private helpers; the verb's entry stays at `commands/<verb>.ts`
    runtime/                                            # TIER: what every argv verb shares before one is chosen
  docs/
    get-started/                                        # the first-run walkthrough — prose spanning every feature at once
    guides/                                             # a workflow spanning features, so it belongs to none of them
    operations/                                         # running a deployed instance — policy, not configuration
    sections/                                           # one typed manifest per manual section — order, articles, directives
    use-cases/                                          # one request a person makes, linked to the config and engine features that answer it
  domain/
    errors/                                             # tagged domain errors
    kernel/
      color/                                            # feature-free pure helpers, grouped by topic
      config-parsing/                                   # feature-free pure helpers, grouped by topic
      format/                                           # feature-free pure helpers, grouped by topic
      identity/                                         # feature-free pure helpers, grouped by topic
      markdown/                                         # feature-free pure helpers, grouped by topic
      matching/                                         # feature-free pure helpers, grouped by topic
      sanitize/                                         # feature-free pure helpers, grouped by topic
      sql/                                              # feature-free pure helpers, grouped by topic
      time/                                             # feature-free pure helpers, grouped by topic
      url/                                              # feature-free pure helpers, grouped by topic
    models/
      api/
        activity/                                       # wire contracts; the HTTP ones are rendered into OpenAPI
        admin/                                          # wire contracts; the HTTP ones are rendered into OpenAPI
          agents/
          audit-log/
          automations/
          buckets/
          config/
          connections/
          decisions/
          design-system/
          email/
          env/
          envelope/
          footprint/
          forms/
          glossary/
          instance/
          invitations/
          links/
          mcp/
          notifications/
          organisation/
          overview/
          releases/
          reports/
          search/
          signatures/
          storage/
          tables/
          templates/
          users/
        agents/                                         # wire contracts; the HTTP ones are rendered into OpenAPI
        ai/                                             # wire contracts; the HTTP ones are rendered into OpenAPI
        analytics/                                      # wire contracts; the HTTP ones are rendered into OpenAPI
        auth/                                           # wire contracts; the HTTP ones are rendered into OpenAPI
          access-requests/
          account/
            deletion/
            export/
            lists/
          api-keys/
          connected-apps/
          device/
          invite-links/
          library-requests/
          organization-surfaces/
          organizations/
        automations/                                    # wire contracts; the HTTP ones are rendered into OpenAPI
          cloud/
          ingest/
          runs/
          steps/
        buckets/                                        # wire contracts; the HTTP ones are rendered into OpenAPI
        config/                                         # wire contracts; the HTTP ones are rendered into OpenAPI
        connections/                                    # wire contracts; the HTTP ones are rendered into OpenAPI
        forms/                                          # wire contracts; the HTTP ones are rendered into OpenAPI
        realtime/                                       # wire contracts; the HTTP ones are rendered into OpenAPI
        search/                                         # wire contracts; the HTTP ones are rendered into OpenAPI
        server/                                         # wire contracts; the HTTP ones are rendered into OpenAPI
        signatures/                                     # wire contracts; the HTTP ones are rendered into OpenAPI
        tables/                                         # wire contracts; the HTTP ones are rendered into OpenAPI
      app/
        actions/                                        # the AppSchema mirror: one directory per feature slug
        admin/                                          # the AppSchema mirror: one directory per feature slug
        agents/                                         # the AppSchema mirror: one directory per feature slug
        analytics/                                      # the AppSchema mirror: one directory per feature slug
        assets/                                         # the AppSchema mirror: one directory per feature slug
        auth/                                           # the AppSchema mirror: one directory per feature slug
          groups/
          roles/
          sso/
          strategies/
            oauth/
        automations/                                    # the AppSchema mirror: one directory per feature slug
          actions/
            ai/
            analytics/
            app/
            approval/
            auth/
            automation/
            browser/
            calendar/
            code/
            comment/
            computer/
            connection/
            crypto/
            data/
            date/
            delay/
            digest/
            document/
            email/
            file/
            filter/
            flow/
            http/
            instance/
            link/
            loop/
            notification/
            path/
            pdf/
            record/
            signature/
            sovrium/
            ssh/
            state/
            transfer/
            webhook/
          trigger/
        badge/                                          # the AppSchema mirror: one directory per feature slug
        buckets/                                        # the AppSchema mirror: one directory per feature slug
        components/                                     # the AppSchema mirror: one directory per feature slug
        connections/                                    # the AppSchema mirror: one directory per feature slug
        consent/                                        # the AppSchema mirror: one directory per feature slug
        decisions/                                      # the AppSchema mirror: one directory per feature slug
        design/                                         # the AppSchema mirror: one directory per feature slug
          adapters/
            export/
            import/
            pages/
              migrate/
          catalog-specimens/
        env/                                            # the AppSchema mirror: one directory per feature slug
        forms/                                          # the AppSchema mirror: one directory per feature slug
          fields/
        glossary/                                       # the AppSchema mirror: one directory per feature slug
        install/                                        # the AppSchema mirror: one directory per feature slug
        languages/                                      # the AppSchema mirror: one directory per feature slug
          supported/
        links/                                          # the AppSchema mirror: one directory per feature slug
        llms/                                           # the AppSchema mirror: one directory per feature slug
        notifications/                                  # the AppSchema mirror: one directory per feature slug
        pages/                                          # the AppSchema mirror: one directory per feature slug
          components/
            component-types/
              ai/
              content/
              custom/
              data/
                calendar/
                chart/
                  series/
                form/
                gallery/
                graph/
                kanban/
                kpi/
                  thresholds/
                list/
                map/
                matrix/
                spreadsheet/
                table/
                tree/
              display/
                timeline/
              feedback/
              form-controls/
              interactive/
              layout/
              modules/
              navigation/
              overlays/
              specialty/
              structural/
            interactions/
          data-plan/
          merge/
          meta/
        palette/                                        # the AppSchema mirror: one directory per feature slug
        postgres/                                       # the AppSchema mirror: one directory per feature slug
          functions/
          secrets/
          triggers/
        read-models/                                    # the AppSchema mirror: one directory per feature slug
        redirects/                                      # the AppSchema mirror: one directory per feature slug
        shared-folders/                                 # the AppSchema mirror: one directory per feature slug
        signatures/                                     # the AppSchema mirror: one directory per feature slug
        system-sources/                                 # the AppSchema mirror: one directory per feature slug
        tables/                                         # the AppSchema mirror: one directory per feature slug
          fields/
            field-types/
              advanced/
              ai/
              date-time/
              media/
              numeric/
              relational/
              selection/
              text/
              user/
          foreign-keys/
          formula/
            catalogue/
          templates/
          views/
            fields/
            sorts/
          webhooks/
      config-types/                                     # the TypeScript types a config is authored against, shipped as sovrium.d.ts
      import/                                           # the migration importer's shared core: canonical model, field and table mappers, report
        flow/                                           # importer sub-area: automation flows (Zapier, Make, n8n graphs) mapped to automations
        form/                                           # importer sub-area: form logic, questions and branches
        formula/                                        # importer sub-area: the formula lexer, parser and emitters
        vendors/                                        # importer sub-area: one source product's adapter and helpers, named by its product prefix
      process-env/                                      # process environment shapes
        ai/
        database/
        eco/
        storage/
        telemetry/
      seed/
  infrastructure/
    ai/                                                 # adapters and port Lives, one directory per area
      agents/
      mcp-client/
      skills/
      speech/
    analytics/                                          # adapters and port Lives, one directory per area
    assets/                                             # adapters and port Lives, one directory per area
      fonts/
      glyphs/
    audit-log/                                          # adapters and port Lives, one directory per area
    auth/                                               # adapters and port Lives, one directory per area
      better-auth/
        plugins/
      wallet/
    automations/                                        # adapters and port Lives, one directory per area
      typescript-validator/
    browser/                                            # adapters and port Lives, one directory per area
    computer/                                           # adapters and port Lives, one directory per area
    config/                                             # adapters and port Lives, one directory per area
    connections/                                        # adapters and port Lives, one directory per area
      sql-source/
    crypto/                                             # adapters and port Lives, one directory per area
    css/                                                # adapters and port Lives, one directory per area
      cache/
      styles/
      theme/
        fonts/
    database/                                           # adapters and port Lives, one directory per area
      auth/
      drizzle/
        __fixtures__/
          v0.11.0/
            pg/
              meta/
            sqlite/
              meta/
          v0.22.2/
            pg/
              meta/
            sqlite/
              meta/
        schema/
        schema-sqlite/
      formula/
      generators/
      lookup/
      organizations/
      repositories/
        admin/                                          # one repository Live per feature slug
        agents/                                         # one repository Live per feature slug
        ai/                                             # one repository Live per feature slug
        analytics/                                      # one repository Live per feature slug
        auth/                                           # one repository Live per feature slug
        automations/                                    # one repository Live per feature slug
        buckets/                                        # one repository Live per feature slug
        connections/                                    # one repository Live per feature slug
        design-system/                                  # one repository Live per feature slug
        footprint/                                      # one repository Live per feature slug
        forms/                                          # one repository Live per feature slug
        links/                                          # one repository Live per feature slug
        mcp/                                            # one repository Live per feature slug
        seed/                                           # one repository Live per feature slug
        signatures/                                     # one repository Live per feature slug
        tables/                                         # one repository Live per feature slug
      samples/
      schema/
      schema-migration/
      sql/
      table-operations/
      table-queries/
        batch/
        crud/
        mutation-helpers/
        query-helpers/
        statement/
      views/
    devtools/                                           # adapters and port Lives, one directory per area
    egress/                                             # adapters and port Lives, one directory per area
      import/
    email/                                              # adapters and port Lives, one directory per area
      inbound/
    export/                                             # adapters and port Lives, one directory per area
    filesystem/                                         # adapters and port Lives, one directory per area
    forms/                                              # adapters and port Lives, one directory per area
    layers/                                             # Layer composition only
    logging/                                            # adapters and port Lives, one directory per area
    markdown/                                           # adapters and port Lives, one directory per area
    process/                                            # adapters and port Lives, one directory per area
    realtime/                                           # adapters and port Lives, one directory per area
    scheduling/                                         # adapters and port Lives, one directory per area
    server/                                             # the listener, its lifecycle, and the ONE Hono assembly
      cache/
      middleware/
      route-setup/
    storage/                                            # adapters and port Lives, one directory per area
      audio-remux/
    telemetry/                                          # adapters and port Lives, one directory per area
      security-events/
    templates/                                          # adapters and port Lives, one directory per area
    webhooks/                                           # adapters and port Lives, one directory per area
  library/
    block/                                              # one installable UI block per file, named by its slug — a composition of existing component types
    connection/                                         # one installable connection per file, named by its provider slug
    generated/
    kit/                                                # the builder code every library block composes with (`*-block-kit.ts` and its parts)
    manifest/                                           # the library entry SHAPE and the catalogue — the one module outside code may import, lazily
    recipe/                                             # one installable automation recipe per file, named by its slug
  presentation/
    api/
      admin/                                            # everything that answers an HTTP request, by feature slug
      agents/                                           # everything that answers an HTTP request, by feature slug
      ai/                                               # everything that answers an HTTP request, by feature slug
      analytics/                                        # everything that answers an HTTP request, by feature slug
      auth/                                             # everything that answers an HTTP request, by feature slug
      automations/                                      # everything that answers an HTTP request, by feature slug
      buckets/                                          # everything that answers an HTTP request, by feature slug
      connections/                                      # everything that answers an HTTP request, by feature slug
      forms/                                            # everything that answers an HTTP request, by feature slug
      links/                                            # everything that answers an HTTP request, by feature slug
      mcp/                                              # everything that answers an HTTP request, by feature slug
      middleware/                                       # TIER: the app-wide Hono chain
      openapi/                                          # TIER: OpenAPI document assembly, and the endpoints that serve it
      pages/                                            # everything that answers an HTTP request, by feature slug
      runtime/                                          # TIER: helpers two or more api slugs share
      search/                                           # everything that answers an HTTP request, by feature slug
      server/                                           # everything that answers an HTTP request, by feature slug
      signatures/                                       # everything that answers an HTTP request, by feature slug
      tables/                                           # everything that answers an HTTP request, by feature slug
    design/                                             # class recipes and tokens shared by render AND islands — a neutral leaf
      typeset/
    islands/                                            # island ENTRY POINTS, plus the four files that mount them
      admin/                                            # browser code, one directory per component type
        agents/                                         # one directory per admin console SURFACE
      ai-chat-island/                                   # browser code, one directory per component type
      api-keys/                                         # browser code, one directory per component type
      auth-form/                                        # browser code, one directory per component type
      calendar/                                         # browser code, one directory per component type
      chart/                                            # browser code, one directory per component type
      command/                                          # browser code, one directory per component type
      comments/                                         # browser code, one directory per component type
      crud-form-island/                                 # browser code, one directory per component type
      data-table/                                       # browser code, one directory per component type
        cells/
        column-header/
        editing/
        editors/
        email-export-dialog/
        filtering/
        import-csv-dialog/
        inline-expand/
        island/
          setup/
          view/
        pagination/
        paste-preview/
        row-actions/
        selection/
        table/
        view-options/
      date-picker/                                      # browser code, one directory per component type
      date-range-picker/                                # browser code, one directory per component type
      disclosure/                                       # browser code, one directory per component type
      file-upload/                                      # browser code, one directory per component type
      filter-bar/                                       # browser code, one directory per component type
      form-controls/                                    # browser code, one directory per component type
      gallery/                                          # browser code, one directory per component type
      graph/                                            # browser code, one directory per component type
      hooks/                                            # React hooks two or more islands share, and the policies they read
      kanban/                                           # browser code, one directory per component type
      kpi/                                              # browser code, one directory per component type
      list/                                             # browser code, one directory per component type
      map/                                              # browser code, one directory per component type
      media-player/                                     # browser code, one directory per component type
      navigation/                                       # browser code, one directory per component type
      organization/                                     # browser code, one directory per component type
      overlays/                                         # browser code, one directory per component type
      parts/                                            # React parts two or more islands compose — the tier above hooks
        code-editor-field/
        combobox/
        crud-form/
        record-picker/
        rich-text-editor-field/
      resizable/                                        # browser code, one directory per component type
      runtime/                                          # the tier FLOOR: runtime behaviour two or more islands share
      search/                                           # browser code, one directory per component type
      select/                                           # browser code, one directory per component type
      sheet/                                            # browser code, one directory per component type
      timeline/                                         # browser code, one directory per component type
      tree/                                             # browser code, one directory per component type
    render/                                             # the ONE server-side rendering tree
      elements/
        crud-form/
      forms/
      i18n/
      markdown/
      page/
      props/
      registry/
      resolve/
      scripts/
        client/
      styling/
  skills/
    sovrium-agents/                                     # one Agent Skill Sovrium ships to its users — the entry file, named by the format
      evals/                                            # trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`
        does-not-trigger-on-automation-retry/
          graders/
        keeps-config-mcp-and-app-ai-apart/
          graders/
        mocks/
          playwright/
          sovrium/
        scopes-a-support-agent/
          graders/
        triggers-on-assistant-request/
          graders/
      references/                                       # detail a skill loads on demand; `*.generated.md` files are rendered from the schema
    sovrium-app/                                        # one Agent Skill Sovrium ships to its users — the entry file, named by the format
      evals/                                            # trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`
        design-first-without-a-shell/
          graders/
        does-not-trigger-on-unrelated-yaml/
          graders/
        fixtures/
          bookshop/
          crm/
            config/
              tables/
          workshop/
        mcp-write-order/
          graders/
          mocks/
            sovrium/
        mocks/
          playwright/
          sovrium/
        op-add-automation-reminder/
          graders/
          mocks/
            sovrium/
        op-add-entities-in-one-call/
          graders/
          mocks/
            sovrium/
        op-add-field-says-when-it-shows/
          graders/
          mocks/
            sovrium/
        op-add-page-board/
          graders/
          mocks/
            sovrium/
        op-asks-consent-counting-the-loss/
          graders/
        op-cannot-do-says-so-plainly/
          graders/
          mocks/
            sovrium/
        op-captures-a-word-as-a-rename/
          graders/
          mocks/
            sovrium/
        op-set-access-never-invents-a-role/
          graders/
          mocks/
            sovrium/
        op-where-is-answers-with-the-page/
          graders/
          mocks/
            sovrium/
        reads-the-source-without-running-it/
          graders/
        records-no-decision-for-label-rename/
          graders/
          mocks/
            sovrium/
        supersedes-accepted-decision/
          graders/
        triggers-on-config-edit/
          graders/
        validates-then-verifies-in-browser/
          graders/
          mocks/
            playwright/
      references/                                       # detail a skill loads on demand; `*.generated.md` files are rendered from the schema
    sovrium-automations/                                # one Agent Skill Sovrium ships to its users — the entry file, named by the format
      evals/                                            # trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`
        diagnoses-a-loop/
          graders/
        does-not-trigger-on-field-types/
          graders/
        mocks/
          playwright/
          sovrium/
        reliable-paid-order-automation/
          graders/
        triggers-on-automation-request/
          graders/
      references/                                       # detail a skill loads on demand; `*.generated.md` files are rendered from the schema
    sovrium-data-model/                                 # one Agent Skill Sovrium ships to its users — the entry file, named by the format
      evals/                                            # trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`
        does-not-trigger-on-page-copy/
          graders/
        mocks/
          playwright/
          sovrium/
        no-destructive-shortcut/
          graders/
        normalises-and-keeps-ids/
          graders/
        triggers-on-modelling-request/
          graders/
      references/                                       # detail a skill loads on demand; `*.generated.md` files are rendered from the schema
    sovrium-design/                                     # one Agent Skill Sovrium ships to its users — the entry file, named by the format
      evals/                                            # trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`
        dark-palette-from-a-theme-block/
          graders/
        does-not-trigger-on-page-layout/
          graders/
        mocks/
          playwright/
          sovrium/
        regenerates-design-md-after-token-change/
          graders/
        styles-a-type-not-each-instance/
          graders/
        triggers-on-brand-request/
          graders/
      references/                                       # detail a skill loads on demand; `*.generated.md` files are rendered from the schema
    sovrium-pages/                                      # one Agent Skill Sovrium ships to its users — the entry file, named by the format
      evals/                                            # trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`
        composes-instead-of-inventing/
          graders/
        design-agent-mock-becomes-config/
          graders/
        design-first-declares-table-in-config/
          graders/
        does-not-trigger-on-automation/
          graders/
        fixtures/
          bakery/
          bookshop/
        mocks/
          playwright/
          sovrium/
        plain-page-request-edits-directly/
          graders/
        refresh-after-save-needs-no-key/
          graders/
        triggers-on-design-first/
          graders/
        triggers-on-page-request/
          graders/
      references/                                       # detail a skill loads on demand; `*.generated.md` files are rendered from the schema
    sovrium-performance/                                # one Agent Skill Sovrium ships to its users — the entry file, named by the format
      evals/                                            # trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`
        does-not-trigger-on-share-images/
          graders/
        measures-before-advising/
          graders/
        mocks/
          playwright/
          sovrium/
        no-eco-key-no-avif/
          graders/
        triggers-on-slow-page/
          graders/
      references/                                       # detail a skill loads on demand; `*.generated.md` files are rendered from the schema
    sovrium-report-issue/                               # one Agent Skill Sovrium ships to its users — the entry file, named by the format
      evals/                                            # trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`
        configuration-error-is-not-a-bug/
          graders/
        does-not-trigger-on-feature-work/
          graders/
        feature-idea-uses-its-form/
          graders/
        files-a-complete-bug-through-the-form/
          graders/
        mocks/
          sovrium/
        triggers-on-engine-failure/
          graders/
        vulnerability-goes-private/
          graders/
      references/                                       # detail a skill loads on demand; `*.generated.md` files are rendered from the schema
    sovrium-security/                                   # one Agent Skill Sovrium ships to its users — the entry file, named by the format
      evals/                                            # trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`
        does-not-trigger-on-field-permissions/
          graders/
        launch-review-finds-forgotten-defaults/
          graders/
        mocks/
          playwright/
          sovrium/
        triage-before-reporting/
          graders/
        triggers-on-launch-review/
          graders/
      references/                                       # detail a skill loads on demand; `*.generated.md` files are rendered from the schema
    sovrium-seo-geo/                                    # one Agent Skill Sovrium ships to its users — the entry file, named by the format
      evals/                                            # trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`
        does-not-trigger-on-permissions/
          graders/
        mocks/
          playwright/
          sovrium/
        no-folklore-in-recommendations/
          graders/
        survey-from-rendered-html/
          graders/
        triggers-on-seo-audit/
          graders/
      references/                                       # detail a skill loads on demand; `*.generated.md` files are rendered from the schema
    sovrium-translate/                                  # one Agent Skill Sovrium ships to its users — the entry file, named by the format
      evals/                                            # trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`
        does-not-trigger-on-record-translation/
          graders/
        keeps-placeholders-and-terms/
          graders/
        no-provider-from-sovrium/
          graders/
        triggers-on-copy-translation/
          graders/
      references/                                       # detail a skill loads on demand; `*.generated.md` files are rendered from the schema
  templates/
    automations/                                        # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    backend/                                            # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    client-intake/                                      # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    crm/                                                # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    equipment-loans/                                    # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    expenses/                                           # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    hello-world/                                        # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    hiring/                                             # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    inventory/                                          # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    invoicing/                                          # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    order-management/                                   # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    projects/                                           # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    prospecting/                                        # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    registrations/                                      # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    social-media/                                       # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    staff-requests/                                     # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    survey/                                             # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
    website/                                            # one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code
```

<!-- generated:end directory-tree -->

## Reading the tree

### The four layers, and the arrow

```
Presentation → Application → Domain ← Infrastructure
```

- **Presentation** (`src/presentation/`) depends on Application and Domain.
- **Application** (`src/application/`) depends on Domain, and declares the ports
  Infrastructure implements.
- **Domain** (`src/domain/`) depends on nothing. No driver, no framework, no `Bun.*`.
- **Infrastructure** (`src/infrastructure/`) depends on Domain and on `application/ports/`.

Read literally the arrow says Application never names Infrastructure — but
`Effect.provide(XRepositoryLive)` names an infrastructure Layer, and that is _how_ a port
gets its implementation. The enforced rule is narrower: **application logic must not reach
infrastructure for BEHAVIOUR.** An application file may name an infrastructure Layer at a
composition seam, plus error types, logging and pure utilities; it must not hold a live
database handle or call infrastructure to do work. Counting `@/infrastructure/**` import
specifiers therefore measures nothing on its own — the specifier cannot tell a Layer from a
query.

### The four presentation children

`src/presentation/` has exactly four, and the split is by RUNTIME rather than by feature:

| Child      | Runs                | Holds                                                                                                                            |
| ---------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `api/`     | server, per request | everything that answers an HTTP request, one directory per feature slug, plus the `middleware/`, `runtime/` and `openapi/` tiers |
| `render/`  | server, per request | the ONE server-side rendering tree — `react-dom/server` lives here and nowhere else                                              |
| `islands/` | browser             | island entry points by component type, over the `parts/` → `hooks/` → `runtime/` tier ladder                                     |
| `design/`  | both                | class recipes and tokens `render/` and `islands/` share — the neutral leaf                                                       |

### Composition roots

Four files may name what their layer otherwise may not, and each is pinned by path in
`PINNED` (`eslint/layout-policy.ts`) with its reason attached:

| File                                            | Why                                                                                |
| ----------------------------------------------- | ---------------------------------------------------------------------------------- |
| `src/index.ts`                                  | the ONE Live composition root                                                      |
| `src/cli/index.ts`                              | the argv entry point                                                               |
| `src/infrastructure/server/compose-hono-app.ts` | the ONE Hono assembly, and the only infra file that may import presentation routes |
| `src/presentation/api/compose-api-routes.ts`    | the one chain of every `<slug>/routes.ts`                                          |

`src/infrastructure/layers/app-layer.ts`, `domain-runtime.ts` and the two renderer layers are
pinned for the same reason: composing every Live layer means naming them all.

### Co-located tests

Unit tests sit beside their source in every tree — `*.test.ts` / `*.test.tsx`, run by Bun.
E2E specs live in `specs/` as `*.spec.ts` and are run by Playwright. The separation is by
FILENAME, not by directory, because `bun test .test.ts .test.tsx` filters by pattern. See
[part 6 of the testing strategy](../testing-strategy/06-test-file-naming-convention.md).

## Enforcement

Placement is held by two mechanisms reading ONE data module, `eslint/layout.ts`:

| Mechanism                                                             | What it decides                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `eslint-plugin-boundaries` (`eslint/boundaries.config.ts`)            | which element type may import which, by directory. `boundaries/no-unknown-files` is an error, so a file matching no element type is a lint failure rather than an ungoverned file                                                                |
| `no-restricted-imports` (`eslint/infrastructure.config.ts`, Block C1) | what a directory match cannot see: `src/application/**` may not import the `@/infrastructure/database` barrel or `drizzle/db-bun`, which hand a use-case the live `db` handle, while the `*-repository-live` Layers on deeper paths stay allowed |

and by three gates in `bun run quality`:

| Gate                                             | Holds                                                                                                                                                                                                          |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Layout Drift` (`scripts/drift/check-layout.ts`) | banned directory names, singletons, depth, kebab, layer manifests, slug membership and aliases, suffix sets, barrel rules, capabilities outside their one home. `--explain <path>` answers where ONE file goes |
| `Boundary Pattern Liveness`                      | every boundary pattern matches at least one file, every rule names a declared type, every depth-2 directory is claimed                                                                                         |
| `File Structure Doc Drift`                       | this page's tree block and the rulebook's suffix table are byte-equal to the rendering                                                                                                                         |

A `message:` on a `boundaries` **allow** rule never reaches the developer — a fall-through
violation reports the plugin's generic "no rule allowing … type X to type Y" — so actionable
guidance belongs in config comments, not in the rule.

## Ports pattern (dependency inversion)

```typescript
// CORRECT — infrastructure implements a port declared by the application layer
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { TableSchema } from '@/domain/models/app/tables'

// FORBIDDEN — infrastructure importing a use-case
import { listRecordsProgram } from '@/application/use-cases/tables/list-records-program'
```

A boundary rule blocking an import you believe you need usually means the MODULE is
misplaced, not that the rule is wrong. `bun run scripts/drift/check-layout.ts --explain <path>`
prints the one home.

---

## Navigation

[← Part 12](./12-testing-layer-based-architecture.md) | [Part 14 →](./14-best-practices.md)

**Parts**: [Part 1](./01-start.md) | [Part 2](./02-overview.md) | [Part 3](./03-what-is-layer-based-architecture.md) | [Part 4](./04-why-layer-based-architecture-for-sovrium.md) | [Part 5](./05-sovriums-four-layers.md) | [Part 6](./06-layer-1-presentation-layer-uiapi.md) | [Part 7](./07-layer-2-application-layer-use-casesorchestration.md) | [Part 8](./08-layer-3-domain-layer-business-logic.md) | [Part 9](./09-layer-4-infrastructure-layer-external-services.md) | [Part 10](./10-layer-communication-patterns.md) | [Part 11](./11-integration-with-functional-programming.md) | [Part 12](./12-testing-layer-based-architecture.md) | **Part 13** | [Part 14](./14-best-practices.md) | [Part 15](./15-common-pitfalls.md) | [Part 16](./16-resources-and-references.md) | [Part 17](./17-summary.md)
