# Trusted asset API milestone

This milestone adds the HTTPS vaultAssets function. It is undeployed and is not our client storage path yet. Use the same Expo Go-compatible HTTPS transport when integrating the clients. There are no native-only dependencies.

Requests require a verified, non-revoked Firebase session, the configured Web origin when present, and provider TOTP when the current cutover policy requires it. Deletion also requires an authentication time within five minutes. Internal owner, asset and share collections are server-only.

- begin binds a client idempotency ID and exact encrypted byte count to the caller UID and one opaque Cloudinary ID. The signed raw authenticated upload disables overwrite. Retries reuse the identity and signature timestamp.
- finalize looks up the actual provider record. It checks ID, delivery/resource type and exact byte count before setting the immutable provider asset ID in a transaction. A client cannot finalize another account's ID. Expired or mismatched intents fail closed.
- download resolves the current broker asset and signs a short URL by immutable asset ID.
- delete moves the asset to deleting before contacting the provider. This immediately blocks new broker access. A lost response leaves a durable retry state. The confirmed absent or removed asset becomes a tombstone.
- share returns a high-entropy capability to an authenticated owner. Firestore stores only its hash. revoke is idempotent. An authenticated recipient redeems against a transactional snapshot of the current owner, grant and asset. A URL already issued can remain usable until its sixty-second expiry.

Provider credentials belong in the runtime secret store. No client embeds them. No routes were deployed. The Firestore integration uses real emulator transactions and an injected provider transport for negative and failure cases.

## Remaining implementation

- Wire both clients and migrate canonical vault metadata, trash/restore, owner previews and encrypted exports to the trusted broker. Existing owner trash is still a separate source of state. Do not use the broker in a client rollout until that state is enforced at the broker boundary.
- Bind share grants to recipient wrapping. Finish share creation idempotency, upload-intent orphan reconciliation, admission/rate limits and cloud cache verification before pilot traffic.
- Implement nominee invitation outbox with trusted delivery and verified email binding. Keep emergency deadline and revocation checks on the live grant at every file and Will read.
- Finish coordinated account deletion across Auth, Firestore, grants, outstanding uploads and Cloudinary, plus portable authenticated backup and checkpointed restore. Asset deletion is only one part of account deletion.
- Qualify actual signed provider requests, expiry, cleanup, SDK 58 Expo Go and Flutter Web. Expo Go does not support Android remote push or custom native OAuth redirects. Keep email/in-app inbox and supported auth flows as the cross-platform baseline.
