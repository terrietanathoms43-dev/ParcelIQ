# ParcelIQ

Team 3 capstone — parcel tracking and delivery for Swift Flying Couriers.

## Backend integration

The shared backend on `main` implements the existing parcel movement workstream's proposed REST contract. It uses the existing ParcelIQ Supabase project. The staff frontend remains on its own branch until integrated; this commit does not replace its design or claim a live frontend deployment.

- [API and integration guide](docs/backend.md)
- SQL migrations: `supabase/migrations/`
- Rollback-only integration checks: `supabase/tests/parcel_lifecycle.sql`
- HTTP unit tests: `node --test tests/parcel-api.test.mjs` (Node 22+)

The API does not contain sample parcels, service keys, or real customer information. Deployment requires server-side environment configuration, agreed staff provisioning, and integration testing with the actual React application. The courier's final display name, branch list and operational rules should be confirmed with the team.
