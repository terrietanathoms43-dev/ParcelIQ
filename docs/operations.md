# Operations and release runbook

## Prelaunch (required)

1. Complete team approval of branch coverage, failed delivery/return/cancel rules, data retention, who receives updates, and privacy notices. Do not enter genuine customer details during shared operator testing.
2. Select initial verified administrator identity. With an authorized database administrator, provision the corresponding auth.users UUID as admin in parcel_core.staff. Do not make an email address alone authoritative.
3. Change the server so it no longer calls parcel_enroll_operator; remove that RPC's service_role execute privilege and revoke every temporary operator's active access. Do this on the live database before real data is introduced. Plan cutover with the team, rotate sensitive credentials if they were shared, and conduct negative access tests. No runtime testing toggle exists. No administrator is preassigned.
4. Review and reconcile test data (retain, archive, or purge only with recorded approval); ensure no pending test email remains. Take a secure backup before destructive cleanup.
5. Configure Vercel's two public VITE_SUPABASE_* variables; no server role or Brevo key is required there. Configure HTTPS origin, verified SMTP and auth redirect allowlist. Confirm email verification, password recovery, strong password policy, session revocation and optional MFA. Supabase advised that leaked-password protection is disabled; enable if supported by the chosen plan. Never purchase an upgrade without approval.
6. Configure approved verified Brevo sender and API key in Edge secrets, separately from Supabase Auth custom SMTP. The minute scheduler is deployed; it only invokes the worker for eligible opted-in messages and authenticates with a one-time nonce. Check configured worker response and verify a controlled test delivery with an approved recipient, error monitoring and unsubscribe before enabling genuine notifications. Operator-created subscriptions cannot send. See [Brevo setup](brevo.md).
7. Exercise the integrated authenticated React UI; use operator role during team testing, then verify customer's staff route returns 403 after launch cutover. Test real mobile/desktop sign-in, scanner permissions, printed QR, normal and exception lifecycle, signature, reports, notifications, backup/recovery. No deployment or user flows should be declared verified from mocked API tests.
8. Add Vercel firewall/front-door rate limiting and monitoring in addition to the persistent backend limiter; review data volumes, API latency and failure rates. Record approved RPO/RTO and escalation contacts.

## Backups and recovery

Use the existing Supabase dashboard's Backups/Restore feature where included in the plan. Check the actual backup schedule, retention and point-in-time recovery availability in the project before claiming coverage. For plans without managed retention, arrange encrypted scheduled exports to an approved restricted storage destination via the official Supabase database backup/restore procedures. Include private parcel_core, public bookmark data, auth identities and grants; preserve migration history; separately track dashboard SMTP/auth settings and external services (no credentials in Git). Never store raw production exports in Git, chat, or personal unencrypted storage. Signature images stored as database data are sensitive and must be included in the protected recovery plan.

Suggested starting objectives for team approval: daily backup, RPO 24 hours and RTO 4 hours. Use a restricted backup job identity, encrypted transport and storage, retention matched to the client's requirements, and monitor failures. The team selected Supabase-managed daily backups for production. The project is currently on Free, so managed backups are not enabled; upgrade only with approval before real customer data is entered. Pro provides seven days of daily backup retention; longer retention/PITR is a separate decision. No backup restore rehearsal has been performed.

Recovery procedure:
- Record incident, impact, and last known healthy time. Pause writes and worker scheduling through controlled deployment/permission changes.
- Preserve a protected snapshot before attempting repairs. Do not delete live data without explicit team approval.
- Restore the latest known-good backup into a separate recovery environment, never over production as a first step. Align schema migrations, roles, grants, auth identity mappings and configuration.
- Run rollback-only integration SQL, HTTP tests, parcel counts/history/proof checks and staff access denials. Reconcile outbox provider IDs before resuming email to avoid duplicate notifications.
- Approve recovery and traffic cutover, then resume processing. Record actual RPO/RTO and follow-up remediation.

Reference: https://supabase.com/docs/guides/platform/backups

## Current known status

Shared database migrations and rollback-only integration checks applied; no fixture rows retained. HTTP unit tests use mocked external services. The Edge API was deployed and smoke-tested (health, unknown tracking and missing-auth denial). The staff movement UI is integrated with Supabase Auth and the Edge API through a Vercel proxy. Administrator assignment, canonical Auth redirect configuration, authenticated live UI and parcel lifecycle verification, managed backup activation/restore drill and commercial access lockdown remain outstanding. No production credentials or customer records are stored in this repo.
