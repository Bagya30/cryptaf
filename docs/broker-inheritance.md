# Broker-backed nominee delivery

Flutter Web and standard Expo Go now send a signed-in nominee's broker-backed file request to the existing trusted asset API. Existing historical file readers retain their prior paths. Nominees unwrap the file key on-device with the owner's existing offline nominee key. The endpoint returns a short-lived ciphertext URL and never returns plaintext or keys.

The API uses verified Firebase token claims and the existing provider MFA policy. A Firestore transaction checks the active owner and immutable asset, canonical active file and absence of trash, inheritance flag, the nominee's verified email and bound UID, and the live emergency deadline. A check-in or revocation stops new requests. URLs already signed can survive until their existing expiration. Conflicting deadline anchors fail closed and timestamp comparisons retain nanosecond precision.

The regression tests run against Firestore emulator transactions with a test provider transport. They cover a premature and expired deadline, a mismatched account, stale and unverified email, a new check-in, revocation and trash. Existing negative coverage for upload replays, interrupted deletion and expired or revoked external shares continues to run.

Persistent cross-restart upload retry in both clients, recipient-specific external share wraps and UI, and authenticated invitation delivery through a durable outbox remain open. This milestone does not change emergency schedules or enable live invitation delivery.

Live acceptance requires the approved staging Firebase and Cloudinary setup documented for PR #10, actual ciphertext transfers, verified nominee accounts, and physical Expo Go testing. Securely give the nominee their offline key through a separate approved channel. Test that provider-signed URL expiry is enforced and that both staged apps block access after a check-in, trash or revocation.
