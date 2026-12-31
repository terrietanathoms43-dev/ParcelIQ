# ParcelIQ

Team 3 capstone — courier parcel tracking and delivery.

The shared backend on main uses the existing ParcelIQ Supabase project. It implements registration, tracking, QR payload lookup, movement, proof of delivery, failed deliveries, returns and cancellation, dashboard reports, pagination, operator access, administrator authorization, notification outbox and rate limits.

- [Backend API and integration guide](docs/backend.md)
- [Release, backup and recovery runbook](docs/operations.md)
- [Brevo authentication and notification setup](docs/brevo.md)
- SQL migrations: supabase/migrations/
- Rollback-only database tests: supabase/tests/
- HTTP, notification and proxy unit tests: `npm run test:backend` (Node 22+)
- Staff UI: `npm ci`, configure the two `VITE_SUPABASE_*` public values, then `npm run build`. For browser tests, build with fixture-only public values (`VITE_SUPABASE_URL=https://fixture.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_fixture npm run build`), then `npm test`. Browser fixtures are confined to tests.

The API is deployed as the parcel-api Edge Function in the same Supabase project. The parcel-movement staff frontend is integrated on main. It uses email/password Supabase Auth and a same-origin Vercel proxy to the live Edge API. QR scanning, registration, movement, history, and proof of delivery are available to verified operational accounts. The remaining team frontend workstreams are not replaced. The temporary shared operator enrolment intentionally permits all verified sign-ins to access the real operational database while the team tests. It does not grant administrator privileges. Before commercial use, the team must approve the administrator, remove automatic operator enrolment, revoke temporary operator access, reconcile test records, and complete live authenticated end-to-end verification. No fixture parcels or credentials are shipped.
