# console.onrup.com

Static-first Astro + Vue console for the Onrup API. This repository has no
database connection and must never receive Stripe, provider, object-store, or
model-vendor secrets.

```bash
cp .env.example .env
npm install
npm run dev
```

The initial shell covers user-owned full/seed training and evaluation uploads,
durable progress/resume, evaluation gates, endpoints, and Stripe-backed usage.
Authentication and all commercial decisions remain server-side.
