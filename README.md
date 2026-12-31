# ParcelIQ

Team 3 capstone — courier parcel tracking and delivery.

The shared backend on main uses the existing ParcelIQ Supabase project. It implements registration, tracking, QR payload lookup, movement, proof of delivery, failed deliveries, returns and cancellation, dashboard reports, pagination, operator access, administrator authorization, notification outbox and rate limits.

- [Backend API and integration guide](docs/backend.md)
- [Release, backup and recovery runbook](docs/operations.md)
- [Brevo authentication and notification setup](docs/brevo.md)
- SQL migrations: supabase/migrations/
- Rollback-only database tests: supabase/tests/
- HTTP and notification unit tests: node --test tests/*.test.mjs (Node 22+)

The API is deployed as the parcel-api Edge Function in the same Supabase project. The staff frontend remains on its workstream branch; this commit does not replace it. The temporary shared operator enrolment intentionally permits all verified sign-ins to access the real operational database while the team tests. It does not grant administrator privileges. Before commercial use, the team must approve the administrator, remove automatic operator enrolment, revoke temporary operator access, reconcile test records, and complete live authenticated end-to-end verification. No fixture parcels or credentials are shipped.
