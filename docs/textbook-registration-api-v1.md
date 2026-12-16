# AI Office textbook registration API — v1 design

Status: design only; no public endpoint or service credentials are enabled by this document.

## Reuse, not a parallel database

Existing canonical records: Firestore textbooks, problemSources, problemDrafts; existing private R2 originals and Worker /pdf-imports. Keep textbook IDs, source IDs, problem IDs and student records unchanged. No direct AI Office writes to Firestore. Existing browser functions suggestTextbookPdf, textbookRegistrationCatalog, readRegistrationTextbook, registerTextbook, textbookSourcesWithFingerprint, storeTextbookPdf and persistTextbookPdfSource define the reference behavior. Extract shared deterministic catalog and registration logic rather than copying it into a second implementation.

## Transport contract (proposed)

POST /textbook-registration/v1/preview — metadata and file fingerprint only; no writes. Inputs: filename, byteLength, fingerprint, assetKind, optional courseId and textbookId. Output: proposed existing ID or new edition, optional publisher/curriculum, blockers and explicit role/edition confirmation requirements.
POST /textbook-registration/v1/jobs — confirmed plan, idempotency key, role confirmation. Existing textbook ID or explicitly confirmed new edition only. Return job ID, upload state and required parts. Recheck catalog and fingerprint before creating anything.
PUT /textbook-registration/v1/jobs/{id}/parts/{part} — stream binary PDF chunks; adapter to existing source-init/source-part protocol; no new storage layout.
POST /textbook-registration/v1/jobs/{id}/complete — verify fingerprint, archive-original, source-pages when known, and persist existing canonical problemSources record with merge-only behavior.
GET /textbook-registration/v1/jobs/{id} — return durable status, missing parts, retryable errors, canonical textbook/source IDs and verified storage result. Never include student information.
POST /textbook-registration/v1/shared-answers/preview and /confirm — subsequent phase, reuse shared-answer layout and transaction checks; no overwrite of existing answers or approved drafts.

## Security and failure model

Do not expose existing director token or Firebase service account to the office. Use server-side scoped short-lived credentials with textbook intake only; no generic Worker proxy, no student reads, no delete, no AI routes. Bind idempotency to credential scope, canonical edition and verified hash. Reject role conflicts, ambiguous edition, cross-edition duplicate problem PDFs and changed catalog. Existing director flow remains available. Enforce size, content signature and existing fingerprint protocol; never trust a client-supplied page count without validation. Keep partial upload resumable. Report archived but unlinked as incomplete and retry canonical linking without re-upload. Do not claim success until R2 proof and canonical Firestore source are both confirmed. Log job IDs and outcomes, not tokens or PDF content.

## Implementation order

1. Extract/test shared catalog resolution and browser registration adapter; preserve current UI and tests.
2. Add scoped authentication and server-side canonical catalog/persistence adapter with Firestore emulator tests; do not widen existing rules.
3. Add allowlisted Worker transport using existing archive-only path, then connect office UI to preview/confirm/progress/retry.
4. Verify duplicate submission, concurrent same-file requests, ambiguous editions, wrong role, interruption/retry, permissions, existing source and student/ID preservation, zero AI calls. Deploy only after tests and read-only live smoke check; real sample registration requires an authorized PDF.

No external paid AI API; existing storage/compute quotas still apply. No automatic problem segmentation or answer generation.
