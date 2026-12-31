# Brevo email setup

ParcelIQ uses two independent Brevo credentials. Store both in the appropriate dashboard, never in source, browser code or chat.

## Account verification and password reset
In Supabase Auth custom SMTP, use smtp-relay.brevo.com on port 587 with STARTTLS, the Brevo account's SMTP login, the approved verified sender address, the Swiftline Couriers display name, and a dedicated ParcelIQ SMTP key as the password. Configure the application's approved HTTPS site and redirect URLs. Verify a controlled signup and recovery flow. The owner confirmed saving SMTP configuration; actual email delivery must still be tested.

## Parcel-status notifications
In the ParcelIQ Supabase Edge Function secrets, set:
- BREVO_API_KEY: dedicated Brevo transactional API key (not the SMTP key).
- BREVO_SENDER_EMAIL: approved verified sender address.
- BREVO_SENDER_NAME: Swiftline Couriers.
- PARCEL_API_BASE_URL: optional HTTPS base URL for API-backed tracking and unsubscribe links. The deployed Edge URL is the default when PUBLIC_APP_URL is absent. Set a customer-facing URL once the frontend supports both links.

The live pg_cron job calls the private scheduler every minute. The scheduler's configured endpoint is `https://yxvdswxpyefivruigxfg.supabase.co/functions/v1/parcel-api/internal/notifications`. On a new deployment configure it explicitly after migration; do not copy production endpoint into a recovery environment. For example, for the approved project only, set the endpoint on the singleton row in parcel_core.notification_scheduler using the dashboard SQL editor. No recurring long-lived scheduler credential is required. The single-use nonce expires in one minute. Optional CRON_SECRET is for approved manual calls only.

The worker fails closed when credentials are missing. No messages are sent to operator-created subscriptions. At last live check the scheduler authenticated successfully, but returned NOTIFICATIONS_NOT_CONFIGURED because Edge secrets were not yet present. SMTP configuration alone will not resolve this. No actual delivery was attempted. Use an explicitly approved recipient when testing email and confirm unsubscribe. Before commercial use, approve a dedicated company sending domain, set authentication DNS, complete access lockdown and verify error monitoring.

## Recovery
Restore schema migrations and data, re-add secrets from the team's secure credential store, reset worker endpoint for the recovered project and consult the outbox/provider log before re-enabling notifications. Do not send recovered pending events blindly.
