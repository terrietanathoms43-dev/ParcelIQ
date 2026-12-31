# ParcelIQ backend integration contract

## Architecture and configuration

The server uses Supabase Auth's verified user endpoint, with a server-only service-role key for two restricted RPCs. Tables are isolated in the non-exposed parcel_core schema with RLS and no client grants; only the API can read or mutate operational records. Client auth metadata cannot grant staff privileges. Supabase's existing customer bookmark table is preserved and restricted to the owning account.

Set SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY in the server environment (see .env.example). Use the existing ParcelIQ project. Never place the service role key in VITE_ variables, client bundles, repository files, browser storage, or screenshots. The standalone Vercel function is api/index.mjs, with API rewrites in vercel.json. The local HTTP tests run without network credentials.

Staff frontend integration: use Supabase Auth email/password with the existing project configuration; after successful verified email sign-in, attach the current session access token as Authorization: Bearer TOKEN to each staff API call (refresh via the auth client as needed). HttpParcelGateway currently sends credentials but not a bearer token, so the team must wire this into the authenticated shell. Do not use cookie authentication with the current API. The intended deployment is same-origin; split deployments require an explicit narrow CORS policy.

## Staff provisioning

Only an authorized database administrator can grant staff access. Verify the person's account and their real staff role with the courier, then insert their auth.users ID into parcel_core.staff with role 'staff' and the assigned branch, or role 'admin' for a confirmed administrator. Use active=false to revoke operational access immediately. Never let the signup form or front end set a role.

Example template (replace placeholders with the verified values in the dashboard SQL editor):
```sql
insert into parcel_core.staff(user_id,role,branch)
values ('<verified-auth-user-uuid>'::uuid,'staff','Kingston');
```

The three provisional branches match the current movement UI: Kingston, Mandeville, Montego Bay. The team must confirm the client’s actual branches and staff responsibilities before opening the system to real customers.

## Routes

All responses are JSON, Cache-Control: no-store, with a request ID. Staff routes need a verified access token. All staff POST requests additionally require an Idempotency-Key UUID, retained when retrying an uncertain outcome. Public tracking requires an exact high-entropy tracking number; it never returns names, phone numbers, description, signature or staff identifiers.

| Verb | Route | Body / result |
| --- | --- | --- |
| GET | /api/health | Process health only; no database check |
| GET | /api/staff/session | Staff role and assigned branch |
| GET | /api/parcels | Up to 100 latest scoped parcel summaries |
| POST | /api/parcels | sender, recipient, recipientPhone, origin, destination, description, weight (string; empty is allowed); complete Parcel |
| GET | /api/parcels/:trackingNumber | Authorized Parcel |
| POST | /api/parcels/:trackingNumber/movements | status, location; updated Parcel |
| POST | /api/parcels/:trackingNumber/delivery | receivedBy, signaturePng (base64 PNG data URI); updated Parcel including protected proof |
| GET | /api/track/:trackingNumber | Public tracking status and history |

A staff Parcel includes trackingNumber, sender, recipient, recipientPhone, origin, destination, description, weight, history (status, location, recordedAt, oldest first), and optional proof (receivedBy, signaturePng, receivedAt). The server generates tracking numbers in PQ- plus 24 uppercase hexadecimal characters. The frontend generates the QR label using that returned value. The existing staff scanner can look it up directly.

Errors: 400 invalid request / missing idempotency key; 401 sign-in required; 403 staff permission required; 404 PARCEL_NOT_FOUND (including parcels out of branch scope); 409 conflicting transition or idempotency key reused with different input; 413 payload too large; 415 JSON required; 422 invalid data; 503 service unavailable. Do not show server stack traces.

Movement rules: Registered → In transit (origin branch) → At destination branch (destination branch) → Out for delivery (destination branch) → Delivered (destination branch, proof required). Staff can see parcels associated with their branch; only designated branch staff or admins can perform the next legal action. Delivery status and proof are committed atomically. Database time and staff actor are recorded for each movement. Concurrent changes are serialized per parcel; retries with the same key and exact action return the current parcel without duplicating writes. A different payload with the same key is rejected.

Customer bookmark UI can use Supabase Auth and the public.saved_parcels table (user_id defaults to auth.uid(), tracking, saved_at). The client reads/inserts/deletes its own bookmarks and resolves each number through the public tracking endpoint. No saved parcel grants access to any private delivery details.

## Verification and release checklist

- Existing database migration applied; SQL lifecycle integration test ran with service_role and rolled all test rows back.
- API unit suite tests the transport, auth handling, request validation and error mapping with mocked upstream responses; run node --test tests/parcel-api.test.mjs.
- The current deployment has not been exercised with real HTTP requests. Configure server environment, connect to the intended Vercel deployment, test sign-in and token refresh, verify staff provisioning and check public tracking rate limiting at the gateway/firewall before publishing.
- Complete authenticated frontend integration, cross-device QR/camera testing and actual printed-label tests; confirm the client's live branch workflow.
- Set a production backup and recovery plan, signature retention/access policy, monitoring, data privacy notice and operational support procedures. The list endpoint is limited to the latest 100 scoped parcels; pagination/reporting and exceptions such as failed deliveries or returns require team approval.
- Supabase security advisor reports leaked-password protection disabled. Enable it if supported by the project plan, and review email verification/MFA and account/session controls. The private tables intentionally have no client RLS policies; they are inaccessible to the client roles.
- No sample records, no initial staff member, and no live customer record creation.
