/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { Pool } from 'pg'
import type { AddressInfo } from 'node:net'

/**
 * A stand-in for a Supabase project, so no spec ever reaches a real one
 * (`supabase.spec.ts`, US-CLI-IMPORT-SUPABASE).
 *
 * A Supabase project is a PostgreSQL database plus an object store, and both
 * are reproduced here with the shapes Supabase gives them:
 *
 *  - **The database** is a scratch database on the test PostgreSQL container
 *    (`TEST_DATABASE_CONTAINER_URL`, started by global setup), never the app's
 *    own. It holds Supabase's `auth` schema (the `auth.users` columns the
 *    importer reads, `encrypted_password` included so a leak would show, and
 *    `auth.uid()` / `auth.role()` read from the request claims as Supabase
 *    defines them), its `storage` schema (`buckets`, `objects`), a `realtime`
 *    table that must never be imported, and a small "Tasks app" in `public`
 *    whose row-level security covers every row of the translation table:
 *    owner rules in three spellings, `true` for authenticated and for anon,
 *    `auth.role()`, a sub-select, a restrictive policy, a table with RLS off
 *    and one with RLS on and no policy.
 *  - **The Storage API** is a loopback HTTP server answering
 *    `GET /storage/v1/object/<bucket>/<path>` with deterministic bytes, only
 *    when both the `apikey` header and the bearer token carry the service-role
 *    key, as Supabase requires. It logs every request it receives.
 *
 * The roles `anon`, `authenticated` and `service_role` are cluster-wide in
 * PostgreSQL, so they are created once if missing and never dropped.
 */

/** The service-role key the specs export, JWT-shaped and unique enough to grep for. */
export const SERVICE_ROLE_KEY = `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.spec-${randomUUID()}`

/** A bcrypt hash planted in `auth.users.encrypted_password`: it must appear nowhere. */
export const PLANTED_PASSWORD_HASH = '$2a$10$Q8vJ3sR0spec.only.hash.never.copied.Zx7mN2kLpWq4eYt6uI'

/** What the project holds, for the specs' assertions. */
export const SUPABASE_PROJECT = {
  users: {
    /** Confirmed, `full_name` in her metadata. */
    maya: {
      id: '7b1c6a52-1f0e-4f43-9a51-2a3f6d0e8c11',
      email: 'maya@tasks.example',
      name: 'Maya Chen',
    },
    /** Confirmed, `name` in his metadata. */
    leo: {
      id: '0d9e4b3a-6c7f-4e21-8b5d-9f1a2c3e4d22',
      email: 'leo@tasks.example',
      name: 'Léo Martin',
    },
    /** Invited by the team, never accepted. */
    nora: { id: 'e5f60718-293a-4b5c-8d7e-0f1a2b3c4d33', email: 'nora@tasks.example', name: 'nora' },
  },
  /** One anonymous sign-in, one phone-only account, one deleted account. */
  skipped: { anonymous: 1, 'no-email': 1, deleted: 1 },
  /** The `public` tables, by the outcome their row-level security must have. */
  tables: [
    'announcements',
    'audit_events',
    'internal_flags',
    'memberships',
    'projects',
    'tasks',
    'team_notes',
  ],
  buckets: {
    avatars: {
      public: true,
      maxFileSize: 2_097_152,
      allowedMimeTypes: ['image/png', 'image/jpeg'],
      objects: ['maya/face.png', 'leo/face.png'],
    },
    invoices: { public: false, objects: ['2026/INV-0042.pdf'] },
  },
} as const

/** The bytes the Storage stand-in serves for one object. */
export const objectBytes = (bucket: string, path: string): string =>
  `supabase object ${bucket}/${path}\n`

/** Supabase's own schemas, its auth service and a Tasks app built on it. */
const PROJECT_SQL = `
DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;

CREATE SCHEMA auth;
CREATE TABLE auth.users (
  instance_id uuid,
  id uuid PRIMARY KEY,
  aud varchar(255),
  role varchar(255),
  email varchar(255),
  encrypted_password varchar(255),
  email_confirmed_at timestamptz,
  invited_at timestamptz,
  confirmation_sent_at timestamptz,
  last_sign_in_at timestamptz,
  raw_app_meta_data jsonb,
  raw_user_meta_data jsonb,
  created_at timestamptz,
  updated_at timestamptz,
  phone text,
  phone_confirmed_at timestamptz,
  banned_until timestamptz,
  deleted_at timestamptz,
  is_anonymous boolean NOT NULL DEFAULT false
);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
  AS $f$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
  AS $f$ SELECT nullif(current_setting('request.jwt.claim.role', true), '')::text $f$;

CREATE SCHEMA storage;
CREATE TABLE storage.buckets (
  id text PRIMARY KEY,
  name text NOT NULL,
  owner uuid,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  public boolean DEFAULT false,
  avif_autodetection boolean DEFAULT false,
  file_size_limit bigint,
  allowed_mime_types text[],
  owner_id text
);
CREATE TABLE storage.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text REFERENCES storage.buckets (id),
  name text,
  owner uuid,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  last_accessed_at timestamptz DEFAULT now(),
  metadata jsonb,
  version text,
  owner_id text
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Avatar owners upload" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND (SELECT auth.uid())::text = owner_id);

CREATE SCHEMA realtime;
CREATE TABLE realtime.messages (id bigserial PRIMARY KEY, topic text NOT NULL);

CREATE TYPE public.task_status AS ENUM ('todo', 'doing', 'done');

CREATE TABLE public.projects (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  status public.task_status NOT NULL DEFAULT 'todo',
  owner_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  project_id bigint REFERENCES public.projects (id),
  due_on date,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.memberships (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users (id),
  team_id bigint NOT NULL
);
CREATE TABLE public.team_notes (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  team_id bigint NOT NULL,
  note text NOT NULL
);
CREATE TABLE public.announcements (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  body text NOT NULL
);
CREATE TABLE public.audit_events (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  event text NOT NULL
);
CREATE TABLE public.internal_flags (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  flag text NOT NULL
);

-- tasks: the owner rule, in all three spellings Supabase deparses
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their tasks" ON public.tasks FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = owner_id);
CREATE POLICY "Owners create their tasks" ON public.tasks FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = owner_id);
CREATE POLICY "Owners update their tasks" ON public.tasks FOR UPDATE TO authenticated
  USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE POLICY "Owners delete their tasks" ON public.tasks FOR DELETE TO authenticated
  USING (auth.uid() = owner_id);

-- projects: open to signed-in readers, created under auth.role(); update and delete have no policy
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in users read projects" ON public.projects FOR SELECT TO authenticated
  USING (true);
CREATE POLICY "Signed-in users create projects" ON public.projects FOR INSERT
  WITH CHECK (auth.role() = 'authenticated');

-- announcements: public read
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone reads announcements" ON public.announcements FOR SELECT TO anon
  USING (true);

-- memberships: owner read; a restrictive delete rule nothing translates
ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read their memberships" ON public.memberships FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
CREATE POLICY "Memberships are never deleted" ON public.memberships AS RESTRICTIVE FOR DELETE
  TO authenticated USING (false);

-- team_notes: a sub-select through memberships, for every command
ALTER TABLE public.team_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team members manage notes" ON public.team_notes FOR ALL TO authenticated
  USING (team_id IN (SELECT m.team_id FROM public.memberships m WHERE m.user_id = auth.uid()));

-- internal_flags: RLS on and no policy, so Supabase serves it to nobody
ALTER TABLE public.internal_flags ENABLE ROW LEVEL SECURITY;

-- audit_events: RLS left off, so Supabase served it to anyone holding the anon key
`

/** Bucket and object rows, then the Tasks app's rows. */
const ROWS_SQL = `
INSERT INTO auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, invited_at,
  raw_user_meta_data, created_at, phone, deleted_at, is_anonymous) VALUES
  ('${SUPABASE_PROJECT.users.maya.id}', 'authenticated', 'authenticated', 'maya@tasks.example',
   '${PLANTED_PASSWORD_HASH}', '2026-03-02T09:00:00Z', NULL,
   '{"full_name": "Maya Chen", "name": "maya"}', '2026-03-02T08:59:00Z', NULL, NULL, false),
  ('${SUPABASE_PROJECT.users.leo.id}', 'authenticated', 'authenticated', 'leo@tasks.example',
   '${PLANTED_PASSWORD_HASH}', '2026-03-04T10:00:00Z', NULL,
   '{"name": "Léo Martin"}', '2026-03-04T09:58:00Z', NULL, NULL, false),
  ('${SUPABASE_PROJECT.users.nora.id}', 'authenticated', 'authenticated', 'nora@tasks.example',
   NULL, NULL, '2026-04-01T12:00:00Z', '{}', '2026-04-01T12:00:00Z', NULL, NULL, false),
  ('5a5a5a5a-0000-4000-8000-00000000a001', 'authenticated', 'authenticated', NULL,
   NULL, NULL, NULL, '{}', '2026-05-01T00:00:00Z', NULL, NULL, true),
  ('5a5a5a5a-0000-4000-8000-00000000a002', 'authenticated', 'authenticated', NULL,
   '${PLANTED_PASSWORD_HASH}', NULL, NULL, '{}', '2026-05-02T00:00:00Z', '+33639985678', NULL, false),
  ('5a5a5a5a-0000-4000-8000-00000000a003', 'authenticated', 'authenticated', 'gone@tasks.example',
   '${PLANTED_PASSWORD_HASH}', '2026-02-01T00:00:00Z', NULL, '{}', '2026-02-01T00:00:00Z', NULL,
   '2026-06-01T00:00:00Z', false);

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
  ('avatars', 'avatars', true, 2097152, ARRAY['image/png', 'image/jpeg']),
  ('invoices', 'invoices', false, NULL, NULL);
INSERT INTO storage.objects (bucket_id, name, owner, metadata) VALUES
  ('avatars', 'maya/face.png', '${SUPABASE_PROJECT.users.maya.id}',
   '{"size": 38, "mimetype": "image/png"}'),
  ('avatars', 'leo/face.png', '${SUPABASE_PROJECT.users.leo.id}',
   '{"size": 37, "mimetype": "image/png"}'),
  ('invoices', '2026/INV-0042.pdf', '${SUPABASE_PROJECT.users.maya.id}',
   '{"size": 43, "mimetype": "application/pdf"}');

INSERT INTO public.projects (id, name, created_at) VALUES
  (1, 'Website relaunch', '2026-03-05T09:00:00Z'),
  (2, 'Spring campaign', '2026-03-06T09:00:00Z');
INSERT INTO public.tasks (id, title, status, owner_id, project_id, due_on, created_at) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Draft the hero copy', 'doing',
   '${SUPABASE_PROJECT.users.maya.id}', 1, '2026-03-20', '2026-03-05T10:00:00Z'),
  ('22222222-2222-4222-8222-222222222222', 'Pick the launch date', 'todo',
   '${SUPABASE_PROJECT.users.leo.id}', 2, NULL, '2026-03-06T11:00:00Z'),
  ('33333333-3333-4333-8333-333333333333', 'Order the banners', 'done',
   '${SUPABASE_PROJECT.users.maya.id}', 2, '2026-03-12', '2026-03-06T12:00:00Z');
INSERT INTO public.memberships (user_id, team_id) VALUES
  ('${SUPABASE_PROJECT.users.maya.id}', 7), ('${SUPABASE_PROJECT.users.leo.id}', 7);
INSERT INTO public.team_notes (team_id, note) VALUES (7, 'Weekly sync moves to Thursday');
INSERT INTO public.announcements (body) VALUES ('The spring campaign starts on 1 April');
INSERT INTO public.audit_events (event) VALUES ('task.created');
INSERT INTO public.internal_flags (flag) VALUES ('beta-checkout');
SELECT setval(pg_get_serial_sequence('public.projects', 'id'), 2);
`

/** One request the Storage stand-in received. */
export interface StorageRequest {
  readonly method: string
  readonly path: string
  /** Whether the `apikey` header and the bearer token both carried the service-role key. */
  readonly authorised: boolean
  readonly status: number
}

export interface SupabaseProject {
  /** `postgresql://…/<scratch database>`, the URL a developer copies from the dashboard. */
  readonly dbUrl: string
  /** `http://127.0.0.1:<port>`, the project URL the Storage API answers on. */
  readonly projectUrl: string
  /** The three variables a fetch reads, ready to spread into a spawned env. */
  readonly env: Readonly<Record<string, string>>
  /** Every request the Storage stand-in received, in order. */
  readonly storageRequests: () => readonly StorageRequest[]
  /** Close the Storage stand-in and drop the scratch database. */
  readonly close: () => Promise<void>
}

const withDatabase = (containerUrl: string, database: string): string => {
  const url = new URL(containerUrl)
  url.pathname = `/${database}`
  return url.toString()
}

const OBJECT_PREFIX = '/storage/v1/object/'

/** Answer one Storage request the way Supabase does for the service role. */
const answerStorage = (req: IncomingMessage, res: ServerResponse, log: StorageRequest[]): void => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const authorised =
    req.headers['apikey'] === SERVICE_ROLE_KEY &&
    req.headers['authorization'] === `Bearer ${SERVICE_ROLE_KEY}`
  const send = (status: number, body: string, type = 'application/json'): void => {
    log.push({ method: req.method ?? '', path: url.pathname, authorised, status })
    res.writeHead(status, { 'content-type': type })
    res.end(body)
  }
  if (!authorised) {
    send(
      400,
      JSON.stringify({ statusCode: '403', error: 'Unauthorized', message: 'invalid signature' })
    )
    return
  }
  if (req.method !== 'GET' || !url.pathname.startsWith(OBJECT_PREFIX)) {
    send(
      404,
      JSON.stringify({ statusCode: '404', error: 'not_found', message: 'Object not found' })
    )
    return
  }
  const rest = decodeURIComponent(url.pathname.slice(OBJECT_PREFIX.length))
  const slash = rest.indexOf('/')
  const bucket = rest.slice(0, slash)
  const path = rest.slice(slash + 1)
  const known = Object.entries(SUPABASE_PROJECT.buckets).some(
    ([name, spec]) => name === bucket && (spec.objects as readonly string[]).includes(path)
  )
  if (!known) {
    send(
      404,
      JSON.stringify({ statusCode: '404', error: 'not_found', message: 'Object not found' })
    )
    return
  }
  send(200, objectBytes(bucket, path), path.endsWith('.pdf') ? 'application/pdf' : 'image/png')
}

/**
 * Create the scratch database, load the project, and start the Storage
 * stand-in. Always `close()` it in a `finally`.
 */
export const startSupabaseProject = async (): Promise<SupabaseProject> => {
  const containerUrl = process.env['TEST_DATABASE_CONTAINER_URL']
  if (containerUrl === undefined || containerUrl === '') {
    throw new Error(
      'supabase-project: TEST_DATABASE_CONTAINER_URL is unset; the PostgreSQL container starts in global setup'
    )
  }
  const database = `supabase_fixture_${randomUUID().replaceAll('-', '').slice(0, 16)}`
  const admin = new Pool({ connectionString: containerUrl, max: 1 })
  await admin.query(`CREATE DATABASE "${database}"`)
  const dbUrl = withDatabase(containerUrl, database)
  const pool = new Pool({ connectionString: dbUrl, max: 1 })
  try {
    await pool.query(PROJECT_SQL)
    await pool.query(ROWS_SQL)
  } catch (error) {
    await pool.end()
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`)
    await admin.end()
    throw error
  }
  await pool.end()

  const log: StorageRequest[] = []
  const server = createServer((req, res) => answerStorage(req, res, log))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const projectUrl = `http://127.0.0.1:${port}`

  return {
    dbUrl,
    projectUrl,
    env: {
      SUPABASE_DB_URL: dbUrl,
      SUPABASE_URL: projectUrl,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
    },
    storageRequests: () => [...log],
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`)
      await admin.end()
    },
  }
}
