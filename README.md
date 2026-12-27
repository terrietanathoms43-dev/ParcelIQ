# ParcelIQ — Parcel movement and delivery

Terri-Etana Thoms | React + TypeScript | Mobile-first staff workflow

## Scope

Register parcels, generate printable QR labels, scan a QR code or enter a tracking number, record movements, and capture proof of delivery. The application contains **no seeded parcels, demo buttons, fake records or local in-memory parcel database**. The production bundle sends requests to the team's authenticated parcel API; it cannot register or update parcels without that service.

## Run

Node 22.13+ recommended.

```bash
npm ci
npm run dev
npm run build
```

Set `VITE_PARCEL_API_URL` to the agreed HTTPS API base URL if it is not at the default same-origin `/api`. Browser camera access requires HTTPS or localhost. QR image upload and manual tracking lookup remain available when camera permission is denied. Torch availability depends on the device.

## Staff workflow

1. Register a parcel in two steps: contact information and parcel details. The server supplies the tracking number.
2. Print or download the real QR shipping label. Attach it to the parcel.
3. Tap the QR icon beside tracking-number entry to open the full-screen rear camera; scan the parcel label, use the gallery, or enter the tracking number manually.
4. Verify the located parcel and confirm its next movement. Open the full-width Movement history action in the selected parcel summary to view its chronological record (latest first). History opens in a dialog, not a separate workflow step.
5. When out for delivery, record the recipient's name, draw their signature, and confirm receipt. The focused signing screen has no history, scanner, or alternate parcel actions; Back returns to delivery lookup and asks before discarding unfinished proof. Done returns to lookup after successful receipt. The server must persist the proof and final status atomically.

## Backend integration — proposed contract (Matthew)

`src/domain.ts` owns the gateway interface and client-side validation. `src/api.ts` provides the REST transport used by `src/main.tsx`. Paths and data shapes must be reconciled with Matthew's actual API before release:

- POST /parcels — registration input; returns Parcel with server-issued tracking number and initial history.
- GET /parcels/:trackingNumber — authorized exact lookup; returns Parcel or 404 with code PARCEL_NOT_FOUND.
- POST /parcels/:trackingNumber/movements — {status, location}; returns updated Parcel.
- POST /parcels/:trackingNumber/delivery — {receivedBy, signaturePng}; returns updated Parcel and authorized proof.

Requests include session credentials. Mutation retries carry an Idempotency-Key; server-side idempotency and concurrency guarantees must be implemented. The server must enforce staff roles, branch scope, CSRF protection, validation, legal transitions, audit records, server timestamps and persistent storage. Configure narrowly scoped CORS if cross-origin. Never expose signatures publicly; finalize protected proof storage and response representation with the backend owner. The UI never treats network failure as a successful write.

Registration fields, branches, statuses and design tokens remain provisional until the team agrees on them. Integrate this workstream into the authenticated staff shell, and replace the provisional tokens with Amoy's shared tokens when available. The current standalone frontend cannot yet process real parcels.

## Verification

```bash
npm run build
npx playwright install chromium
npm test
```

Tests intercept the HTTP API with isolated fixtures in `tests/` only. Those fixtures are never compiled into the application. FFmpeg supports the simulated-camera test, or skip it with `npm test -- --grep-invert "live camera"`. Set CHROMIUM_PATH to use an existing Chromium.

18 automated tests passed on December 27, 2026: true QR label generation and decoding, simulated camera scanning, camera permissions and stream cleanup, torch capability, manual lookup, gallery retry, registration validation and draft preservation, movement and delivery, signature touch capture, undo, and cross-tab draft protection, responsive layouts, keyboard, standalone movement-history dialog and accessibility checks, and clean production UI with authorization and service error handling.

Release blockers: agreed and implemented team API, authenticated staff shell, real persistent storage and authorization/integration/security tests, final design tokens, actual phone camera/torch and printed-label verification. The Workstreams document has not been available; this follows the stated team assignment. No service keys or real parcel data are included.
