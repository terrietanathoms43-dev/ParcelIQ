# ParcelIQ — Parcel movement and delivery

Terri-Etana Thoms | Team 3 | Monday, 28 December 2026 checkpoint

A self-contained mobile-first React/TypeScript workstream, designed to be integrated into the shared ParcelIQ application. This is **an isolated training preview, not production software**. Use sample details only. All demo parcels and signatures are held in memory, never transmitted or retained after reload. Customer login, staff authentication, authorization, persistent database and design tokens are owned by the other streams and not duplicated here.

## Getting started

Node 22.13+ recommended.

```bash
npm ci
npm run dev
npm run build
```

Open the local Vite URL. Camera access requires HTTPS or localhost (on a phone, a plain HTTP LAN address is not a secure context). For the real-phone check use an HTTPS preview. Native browser media permissions must be granted; manual entry and QR image upload are always available. A new registration can be located within this same browser session only. A sample parcel (PIQ-DEMO-001) exists in each session, allowing its code to be displayed on a second device and scanned on the phone.

## Monday demo sequence

1. Open Register parcel and fill in fictional sender, recipient, phone, branch, and parcel description. Weight is optional. Submit. The returned tracking number is encoded in a real QR, with a human-readable tracking number and branch route.
2. Print the label or download the complete label PNG (including the QR, route and tracking number). On Scan & move, tap the QR icon in the tracking-number field to open the full-screen scanner, then tap Gallery to upload the QR image you downloaded. Verify that the exact newly registered parcel is selected.
3. Confirm each movement. The UI shows location, status and Jamaica-time history; invalid transitions are rejected. To demonstrate the physical phone camera, display the sample QR on a second device and scan it with the phone.
4. For a parcel out for delivery, open Proof of delivery. Enter a fictional recipient name and draw a signature on the screen. Try Clear/Undo. The draft stays visible if you switch workflow views, but is cleared when you select a different parcel. Confirm delivery. Check that the signature preview, received-by name and timestamp appear, and that the parcel can't be moved again.
5. Reload: intentionally resets the local demo. Permanent and cross-device data requires Matthew's API.

## Module and integration

- `src/domain.ts`: model types, validation, `ParcelGateway` interface and in-memory demo adapter.
- `src/Scanner.tsx`: compact QR-icon entry and full-screen rear-camera scanner (also accessible in Proof of delivery), jsQR decoding, flashlight on supported hardware, Gallery upload, manual-entry fallback, permission handling and stream cleanup.
- `src/SignaturePad.tsx`: mouse/touch pointer capture, responsive drawing, clear/undo, PNG export.
- `src/App.tsx`: responsive registration, printable labels, scanning/movement and proof-of-delivery flows. Accepts a gateway via dependency injection; `src/main.tsx` passes the demo adapter.
- `src/styles.css`: provisional design tokens at :root; replace with the approved shared tokens and shell when provided.

### Handoff for Matthew (proposed, not the confirmed API)
Implement an authenticated `ParcelGateway` matching the interface, then inject it through the team's app shell. Agree on actual endpoint names, identifiers, roles, branch IDs, required registration fields and permitted statuses first. Suggested operations:
- register(input: Registration) -> Parcel with server-generated trackingNumber and initial history;
- find(trackingNumber) -> Parcel | null (staff-scoped exact lookup);
- recordMovement(trackingNumber, status, branch) -> updated Parcel (server validates legal transition, records timestamp and actor);
- confirmDelivery(trackingNumber, receivedBy, signaturePng) -> updated Parcel (server validates current state, securely stores proof and atomically marks delivered).

The backend must own identifier generation, validation, concurrency/idempotency, status rules, timestamps, permissions and audit trails. The final signature should use protected storage (ideally PNG upload or restricted object reference), not publicly accessible data URLs. Only authorized staff may view proofs. No customer access or production data in this preview. Add actual backend integration and authorization tests before using it with real parcels.

## Verification

```bash
npm run build
npx playwright install chromium
npm test
```

Install FFmpeg for the simulated-camera test, or run other tests with `npm test -- --grep-invert "live camera"`. An existing Chrome/Chromium path can be supplied through CHROMIUM_PATH.

Suite checks QR generation and full-label image decoding, simulated live camera input, permission denial and manual fallback, stale lookups, inline validation, printable labels, movement rules, touch signature capture with undo/clear, same-parcel draft retention and resize, proof rendering, repeated delivery rejection, responsive layouts from 320 to 1440 px, and automated axe-core WCAG A/AA accessibility checks on all four workflow views plus the full-screen scanner. The suite also tests modal opening, Escape/close focus restoration, selected-parcel and signature-draft preservation on cancel, gallery retry, torch capability and stream cleanup. A physical phone camera and printed label still need human validation. Automated accessibility testing does not replace a full manual accessibility review.

## Open confirmations

- The Workstreams document itself was not accessible; this follows the assignment message and team operating document.
- Registration fields, status names and branch models are provisional pending team/API contract; design tokens are provisional pending Amoy.
- The first checkpoint is a demo of the three assigned screens. This preview does not implement other team streams, production authentication, persistent records, or the client's Excel import.

### Recorded verification — December 27, 2026

- TypeScript type-check and Vite production build: passed.
- Playwright: 14/14 tests passed, including actual QR decode from generated full-label PNG, simulated video-camera input, mobile touch capture, validation, permission denial, stale lookup protection, signature-draft retention, history, responsive layouts and automated accessibility checks. Mobile and desktop views also visually reviewed.
- The separate HTTPS demo is at https://parceliq-movement-demo.vercel.app/. It is unrelated to the team's real production application.
- Still required: verify the phone's actual camera, print label on real printer, review the Workstreams document, confirm team design tokens and backend contract, integrate and test secure persistence.

No service keys, live records, signatures, or environment files are included.
