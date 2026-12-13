# Academic review approval and enrollment

The proposed rules start with the active Firestore source saved from ruleset 4cddaf24-b844-4fc6-a8b7-2d7eeeed8574. Recheck the active release before any approved change. Keep deployed.firestore.rules intact for rollback. The existing nominee list remains available for non-review owners. Review owners retain their own vault sync but nominee file listings are denied, including after revocation. Existing protected ID, marker and URL write guards apply across owner accounts. Nested legacy trash permissions remain supported.

Run from the isolated checkout, only after separate approval:

    firebase deploy --only firestore:rules --project cryptaf-36296 --config review-rules/proposed.firebase.json
    firebase hosting:channel:deploy academic-review --expires 1d --project cryptaf-36296 --config firebase.academic-preview.json

The Hosting config contains only Hosting. The first preview can register accounts but storage fails closed until the broker URL is configured. Set the broker CORS origin to the exact assigned preview origin. After separately approving and starting the HTTPS tunnel, add its HTTPS URL plus /vaultAssets as CRYPTAF_REVIEW_BROKER_URL in build/academic-review.public.json, rebuild the disposable Flutter Web source using that file and verify with scripts/check-web-artifact.js. Then refresh the same preview after approval. Never use the live Hosting channel. Add the preview to Firebase Auth authorized domains only if required and approved separately.

After the reviewer signs up inside Cryptaf and verifies the email, match the verified account in Firebase Authentication using its UID. With separate approval, create internalReviewEnrollments/{UID} in Firestore using the privileged console with active (boolean true) and runId (string review_academic2026_). No client can read or mutate the document. The broker requires this enrollment on each allowed action as well as a verified, non-revoked ID token. Revoke by setting active to false and retain the document so previously enrolled accounts never reopen nominee list access to broker metadata. New approved UIDs need a document, not a rules release. There is no bulk enrollment or self-approval.

Rules-only rollback after separate approval:

    firebase deploy --only firestore:rules --project cryptaf-36296 --config review-rules/deployed.firebase.json

Stop the broker first. The old rules remove client-write protection for broker records and do not undo data changes, so confirm safe handling of review records before rollback.
