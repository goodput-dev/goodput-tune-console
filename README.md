# goodput-tune-console

**An earlier Goodput project, kept as an archive.** This is the web console of
Goodput's first product: a fine-tuning, evaluation and hosting service that
shipped under the name **Onrup**. Its features are being carried into the
current Goodput console ([console-goodput-dev](https://github.com/goodput-dev/console-goodput-dev))
and [goodput.dev](https://goodput.dev) as **Distill & host**. New work happens
there; this repository is not developed further.

## What it was

A static-first console for the fine-tuning API
([goodput-tune-api](https://github.com/goodput-dev/goodput-tune-api)). It has no
database connection and never holds Stripe, provider, object-store or
model-vendor secrets; authentication and every commercial decision stay
server-side.

| Page | What it covers |
|---|---|
| Sign in | Email magic-link sign-in (`/login`, `/login/verify`) |
| Overview | Live work across data, runs and usage |
| Data | User-owned full and seed training/evaluation uploads, versioned, never overwritten; resumable uploads |
| Evaluations | Evaluation gates for each fine-tune (the shell describes the gate; runs were not wired up yet) |
| Endpoints | Hosted endpoints for tuned models (placeholder; not available yet) |
| Usage | Stripe-backed usage accounting |

Long-running operations report durable progress and can be resumed from the
browser (`src/lib/progress.ts`).

## Stack

- [Astro](https://astro.build) 7, static output, with [Vue](https://vuejs.org) 3 islands
- TypeScript, `astro check` as part of the build
- Served by nginx from a two-stage `Dockerfile` (`nginx-unprivileged`, read-only root filesystem friendly)

## Build

Node 24 (what CI and the Dockerfile use).

```bash
cp .env.example .env    # PUBLIC_ONRUP_API_BASE_URL, default http://localhost:8080
npm ci
npm run dev             # localhost:4321
npm run build           # astro check && astro build -> dist/
```

`PUBLIC_*` values are inlined at build time, so a different API needs a
different build; the `Dockerfile` takes `PUBLIC_ONRUP_API_BASE_URL` as a build
argument. The console's origin must be in the API's
`ONRUP_CORS_ALLOWED_ORIGINS`.

The environment variable names, storage keys and in-app branding still say
Onrup; they are left as they were so the archive builds and behaves exactly as
it shipped.

## Status

Archived. Issues and pull requests are not being taken here; see
[console-goodput-dev](https://github.com/goodput-dev/console-goodput-dev) for
the current console.

MIT, © Goodput. See [LICENSE](LICENSE).
