# Synthetic-only Vercel broker

This branch's Vercel entry point has no production mode. The production Vercel branch remains at `6091ee9e4a45e21cb31168241cd6f02eaee5463c`.

After separate approvals for deployment, provider access and synthetic enrollment, use two brand-new Firebase accounts created through the real app, with controlled email addresses and MFA if their policy requires it. Never reuse an existing UID, legacy vault or previous run prefix. Set the normal Vercel configuration documented in [the hosting runbook](vercel-broker.md), plus:

- `CRYPTAF_SYNTHETIC_ONLY=yes`
- `CRYPTAF_SYNTHETIC_OWNER_UID` and `CRYPTAF_SYNTHETIC_NOMINEE_UID` to the distinct, verified synthetic account UIDs
- `CRYPTAF_REVIEW_RUN_ID=review_<8–24 lowercase alphanumeric characters>_` with a new random run identifier
- `CRYPTAF_UNIFIED_RULES_SHA256=eb24f46b649ecec8583aa8dcff3ec1030583233397fe9016ad1f1fbc06300992`, the normalized fingerprint of the exact reviewed `proposed.firestore.rules`. The adapter rejects other digests and verifies the deployed release for each authenticated operation.
- `CRYPTAF_UNIFIED_WRITES_PAUSED=yes` until specifically approved to upload synthetic files.

Create two administrator-only `internalReviewEnrollments/{uid}` records only after permission, each with `active: true` and `runId` equal to the exact prefix. The entries also prevent the legacy nominee Firestore listing path under the active academic review rules. Test with the clients' existing academic review configuration so they emit the prefix and use the explicitly configured HTTPS broker. Keep the unified client flag off. The academic-review clients select the broker nominee routes through provider staging. The nominee still needs an active, correctly bound invitation and a supported expired deadline.

The owner may upload and manage only this run's assets. The second UID is nominee-only and still needs a current verified binding, elapsed deadline, live asset and unrevoked grant. External share actions are disabled. The provider public ID carries the same prefix; owner control/intent documents live in a private run subcollection, and the owner-wide production nominee cutover marker is untouched. A signed descriptor already issued remains usable until expiry. Removing either test enrollment blocks new descriptor issuance for the run. This does not automatically delete synthetic files; perform any approved cleanup through the scoped owner operations before closing the run.

First validate health, live WIF token exchange and rules fingerprint with writes paused. After approval, verify new encrypted transfers, revoked and unapproved token denial, provider asset identity, nominee checks, trash/restore, and that no existing vault records changed. No scheduler is part of this deployment.
