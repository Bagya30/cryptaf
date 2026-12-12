# Cryptaf combined validation

The combined branch starts from release candidate `f834b388e9e44b2f509023c9f09fa457830081e7` and keeps both exact inputs in its history: backend P0 `d13b4fc2e898d846e822db5f1f8caf90272bf69b` and frontend parity `341b4db178410bb08fbe193297e596251a91b0f1`. It targets the release-candidate branch for draft review. The [P0 migration contract](p0-parity-contract.md) and [provider rollout requirements](security/provider-auth-rollout.md) apply to the combined branch.

## Conflict-resolution summary

| Surface | Resolution |
| --- | --- |
| Dashboard | Retains the frontend home, recent files, tabs, profile and wizard. File detail still receives the authenticated UID. Existing root key unlock returns to the selected file, and an absent key never starts enrollment as part of opening that file. |
| Login and 2FA | Retains the frontend login layout, emulator indicator and MFA presentation. Firebase provider challenges and the existing session gate control sign-in. Local code verification is not an alternate sign-in path. |
| File View | Retains image, text and binary previews and the explicit share action. It refetches active owner metadata from the server, uses P0 version and key selection, preserves the original-password prompt and never retries with another format after an authentication error. Text preview is limited to 16 KiB. |
| Password Manager | Combines the frontend list and form with P0 schema readers, root-key gating, legacy password guidance and clearing of revealed passwords when account or key changes. |
| Trash | Keeps frontend navigation, presentation and confirmation. The P0 transactional trash and restore helpers retain the ID and encrypted metadata, and the UI keeps the row if the operation fails. |
| Nominees and setup | Shows canonical account binding and asks nominees to sign in with their verified email. Legacy verification flags do not complete the wizard or authorize access. Firestore still independently enforces identity, timing and revocation. |
| Profile and notifications | Keeps the new frontend components. Changing an existing local PIN uses the current PIN and its existing lockout. Notification updates and removals change the displayed inbox only after Firestore confirms them. |

The merge leaves Firestore rules, emergency scripts, production Firebase settings, and deployment and scheduler workflows at the P0 versions. It adds only the Expo SDK-matched sharing package needed for local native file sharing.

## Remaining release gates

| Item | Checked on this branch | Still required |
| --- | --- | --- |
| Decrypted export | An explicit confirmation precedes an Android or iOS native handoff. Temporary plaintext is written only inside a dedicated cache directory with opaque unique subdirectories. Failed handoffs and session changes detected before sharing remove their copy. After successful handoff, the app schedules cleanup after 60 seconds and clears leftovers on the next launch. Tests simulate these paths and verify that unrelated cache contents remain intact. | Verify recipient access, cancellation, backgrounding, and force-stop behavior on physical devices. If the process stops, a pending timer cannot run until the app restarts and performs startup cleanup. The app cannot remove a copy retained by a receiving app or identify safely any old loose exports written by the earlier frontend build. Expo Web local file sharing is unavailable. [Expo SDK 58 sharing](https://docs.expo.dev/versions/v58.0.0/sdk/sharing/) |
| Old nominee IDs | Setup and Dashboard count only a canonical email document with an account binding. Existing rules and emulator tests exercise deadline and revocation. | Inventory and reconcile noncanonical invitations without carrying forward trusted status or stale eligibility. Require the nominee to prove the verified email before a new binding. |
| Inline trash | Owner views support both historical inline trash and canonical physical trash. Physical trash is owner-only. | Migrate and validate legacy inline rows before tightening the nominee query and rules. Eligible nominee queries can still return metadata for legacy inline-trash rows. |
| Cloudinary provider authentication | Existing adapter rejects invalid origins or sizes and retains explicit configuration. Synthetic tests verify adapter and ciphertext handling. | Prove signed upload and authorized delivery and deletion in an approved isolated Cloudinary environment on Flutter Web and Expo Go. The existing upload preset and bounded download adapter do not themselves prove provider-side per-user authorization. |
| Formatted Will editing | Canonical Delta retains formatting and embeds on disk. Expo previews supported formatting and declines a flattening edit. Stale conversions preserve the legacy snapshot. | Use Flutter for full editing. Rich editing in Expo and recipient-encrypted Will inheritance remain pending. |

Use synthetic fixtures and loopback Firebase demo projects for service validation. Hosted testing uses the existing test-only workflow. Keep cutover policies, production deployment, billing changes, and scheduled jobs gated.
