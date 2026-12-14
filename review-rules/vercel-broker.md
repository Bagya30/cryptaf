# Cryptaf Vercel Hobby broker

Base commit: `69306fc854158bbc736774d0f39d4a7068f4a3c2`. The Vercel project root is `functions`. Keep Firebase `cryptaf-36296` on Spark. This package serves only vault assets and a local configuration health check. Use it for non-commercial academic work within Hobby quotas.

## Vercel and Google Cloud setup

1. After authorization, create a Vercel project on the personal Hobby account. Import Cryptaf's reviewed hosting branch, set Root Directory to `functions`, Framework Preset to Other, Node.js to 22.x, and enable Fluid Compute. Use the stable production `*.vercel.app` hostname, never a generated Preview URL. Restrict deployment and environment editing to trusted maintainers. The endpoint must be callable by the Firebase client, so confirm the stable alias does not return a Vercel login or redirect. Keep credentials exclusive to this project's Production environment. Do not deploy during setup until deployment is separately approved.
2. In Vercel project settings under Security, enable OIDC Federation with the **Team** issuer mode. Record the team/account slug and the exact Vercel production subject. The expected form is `owner:TEAM:project:PROJECT:environment:production`; use the actual `sub` shown for the deployment. Keep tokens private.
3. In Google Cloud Console select the existing `cryptaf-36296` project. In APIs & Services confirm IAM, Security Token Service, IAM Service Account Credentials, Identity Toolkit, Cloud Firestore, and Firebase Rules APIs are enabled. No service account key is needed. In IAM & Admin → Service Accounts create `cryptaf-broker`. Grant the service account Cloud Datastore User (`roles/datastore.user`), Firebase Authentication Viewer (`roles/firebaseauth.viewer`), and Firebase Rules Viewer (`roles/firebaserules.viewer`). Datastore User grants server data access; the broker is responsible for enforcing owner and nominee access on every operation.
4. In IAM & Admin → Workload Identity Federation create pool `cryptaf-vercel` and OIDC provider `cryptaf-hobby`. Set issuer to `https://oidc.vercel.com/TEAM`, leave JWK upload empty, and configure **Allowed audiences** with `https://vercel.com/TEAM`. Map `google.subject` to `assertion.sub`. Add the condition `assertion.sub == 'owner:TEAM:project:PROJECT:environment:production'` with the exact subject. In the service account's Permissions page, grant only that federated principal `roles/iam.workloadIdentityUser`. The member is `principal://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/cryptaf-vercel/subject/EXACT_SUBJECT`. Use the numeric Google project number. Do not grant the entire pool or Preview deployments access. If organization policy prevents federation, stop and resolve it before deploying.
5. Set the following Vercel Production configuration. Use Config for ordinary values and Secret for `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET`. Enter those credentials directly in the provider console, never in source, build arguments, client configuration, or shared output. Use a dedicated Cloudinary credential where the account allows it.

| Name | Value |
| --- | --- |
| `GCLOUD_PROJECT` | `cryptaf-36296` |
| `GCP_PROJECT_NUMBER` | Numeric project number from Google Cloud |
| `GCP_WORKLOAD_IDENTITY_POOL_ID` | `cryptaf-vercel` |
| `GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID` | `cryptaf-hobby` |
| `GCP_SERVICE_ACCOUNT_EMAIL` | `cryptaf-broker@cryptaf-36296.iam.gserviceaccount.com` |
| `CLOUDINARY_CLOUD_NAME` | `dbkwa74hv` |
| `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Values from the Cloudinary console |
| `CRYPTAF_WEB_ORIGINS` | Exact approved HTTPS origins, comma-separated, without trailing slashes. Set the original Hosting origin only when its use is approved. |
| `CRYPTAF_UNIFIED_VAULT_APPROVED` | `yes` only for separately approved unified broker use |
| `CRYPTAF_UNIFIED_RULES_SHA256` | Normalized SHA-256 of the approved unified rules, computed using `hashRules` in `functions/reviewBroker.js` |
| `CRYPTAF_UNIFIED_WRITES_PAUSED` | `yes` initially. New intents require the explicit value `no`. |

Official references: [Vercel OIDC with Google Cloud](https://vercel.com/docs/oidc/gcp), [Google Federation setup](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-other-providers), [Authentication roles](https://firebase.google.com/docs/projects/iam/roles-predefined-product), [Rules roles](https://docs.cloud.google.com/iam/docs/roles-permissions/firebaserules), and [Firestore roles](https://docs.cloud.google.com/iam/docs/roles-permissions/firestore).

## Validation and cutover

- On the approved deployment, `GET /healthz` returns `configured` when environment validation passes. It performs no provider calls. An authenticated controlled test must verify the real OIDC token exchange, rules fingerprint, revocation lookup, Firestore transactions, and signed Cloudinary transfers.
- In the existing unified client configuration use `CRYPTAF_UNIFIED_BROKER_URL=https://PROJECT.vercel.app/vaultAssets` for Flutter and `EXPO_PUBLIC_CRYPTAF_UNIFIED_BROKER_URL=https://PROJECT.vercel.app/vaultAssets` for Expo. The value is public. Exact lowercase HTTPS syntax and the approved Vercel hostname are required. Rebuild both clients for an endpoint change. Keep academic review and emulator flags off for the unified build.
- Compare the currently deployed rules with a saved rollback copy. Apply the tested unified rules only after separate approval and verify the resulting release fingerprint. Then test existing and new accounts, raw ciphertext upload and download in both directions with a physical Expo Go device, wrong-account denial, token revocation, nominee deadline and revocation, and interrupted finalization. Test shortly after idle. Keep production writes paused until the controlled test is authorized. Cloudinary's published Free raw cap is 10 MB. The clients and broker reserve 16 bytes for AES-GCM, allowing at most 9,999,984 plaintext bytes for each new file. Existing larger files retain their current download bounds.
- Monitor Vercel invocation and CPU quotas, Firebase Spark usage, and Cloudinary storage and Admin API usage. DMS scheduling and delivery are independent of this broker. The host config adds no schedules.

## Rollback

Set `CRYPTAF_UNIFIED_WRITES_PAUSED=yes` and redeploy the same compatible broker. Before using Vercel rollback, make sure the target deployment itself has writes paused because environment settings are deployment-scoped. Existing finalization and reads still work when rules match. Keep a copy of the tested rules, the reviewed build and the active artifact. If unified files already exist, retain the stable broker route, compatible readers and marker-aware rules. Switching to the old Web build or deleting the broker would break access to those file locators. Before any successful unified upload, the separately approved original rules and Web release can be restored after pending provider intents are reconciled. Never reuse credentials or file IDs to force a rollback.

See [the underlying unified-vault rollout plan](unified-rollout.md) for migration and historical nominee limitations.
