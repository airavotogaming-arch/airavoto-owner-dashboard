# Airavoto Owner Cloud Dashboard

Separate owner dashboard for Airavoto Gaming POS.

## Local run

From the repository root, install dependencies and start the service:

```powershell
npm install
npm start
```

Open `http://localhost:10000`. Without B2 settings outside Render/production, development stores POS snapshots in `data/snapshot.json`. The file adapter is for local development only; production never writes snapshots to the service filesystem.

## Production snapshot storage: Backblaze B2

Create a **private** B2 bucket and a dedicated, bucket-restricted S3-compatible application key with read and write access. Do not use the account password or master application key. The key must be able to read and write files in the selected bucket. Copy the bucket's S3 endpoint and region from Backblaze.

Add these environment variables to the existing Render web service:

| Variable | Value |
| --- | --- |
| `B2_ENDPOINT` | The bucket's HTTPS S3 endpoint, e.g. `https://s3.<region>.backblazeb2.com` |
| `B2_REGION` | The matching B2 region, e.g. `us-west-004` |
| `B2_BUCKET` | The exact private bucket name |
| `B2_KEY_ID` | The scoped B2 application key ID |
| `B2_APPLICATION_KEY` | The scoped B2 application key secret |
| `B2_FORCE_PATH_STYLE` | Set to `true` only when the configured S3-compatible endpoint requires path-style bucket addressing |

Do not put credentials in source control, chat, or client-side settings. Render should hold these values as encrypted environment variables. If B2 is unconfigured in production, the snapshot API reports storage unavailable and never silently uses ephemeral local files.

## Owner accounts in Backblaze B2

Owner accounts, salted password hashes, café claims, and session-revocation versions are stored in the existing private B2 bucket at `owner-accounts/registry-v1.json`. The registry is encrypted with AES-256-GCM using a key derived from the stable owner-session secret. Passwords are separately hashed with scrypt, and POS keys are never stored—only their SHA-256 digests are retained. Signed HttpOnly session cookies are stateless, so logging in does not create a new B2 object version. POS snapshots remain separate under `snapshots/`.

Set `OWNER_SESSION_SECRET` to a randomly generated secret with at least 32 characters in Render. Keep the same value across deploys and restarts: changing it invalidates sessions and makes the encrypted account registry unreadable. Store it only as an encrypted Render environment variable. Never commit it or include it in logs. `/api/health` reports account-storage readiness without returning the secret.

Backblaze's S3-compatible `PutObject` reference documents plain object uploads and does not list conditional request headers ([Backblaze API reference](https://www.backblaze.com/apidocs/s3-put-object)); an integration report documents `If-None-Match` returning `501 NotImplemented` from B2 ([ClickHouse issue](https://github.com/ClickHouse/ClickHouse/issues/127483)). The owner registry therefore serializes updates within the dashboard process. Keep the Render service at a single instance; scaling it horizontally can cause concurrent registry writes to overwrite one another. Use a transactional database if multi-instance scaling is needed. Session cookies are HttpOnly, SameSite=Lax and Secure in production. New accounts sign in and recover with a case-insensitive username; recovery also requires a POS API key already claimed by that account. Existing email-based accounts remain accessible by entering their previous email value as the username. A successful reset revokes prior sessions. Accounts may link several cafés, but each POS key can be claimed by only one account. Deleting an account releases all café claims and their POS regeneration locks.

## POS key-regeneration lock

Before replacing an existing Owner Cloud API key, the POS checks `GET /api/owner-key/status` with `X-Airavoto-API-Key`. A claimed key returns `{ "locked": true }`; an unclaimed key returns `{ "locked": false }`. The POS blocks regeneration if the key is claimed, the lock cannot be reached, or the service returns an invalid/error response. Deleting the dashboard account removes the claim, after which POS can verify the unlocked status and regenerate. Initial key generation is allowed because no existing key is being replaced.

## POS API contract

The POS sends a sanitized snapshot to `POST /api/sync` with the API key in the `X-Airavoto-API-Key` header. The dashboard reads the latest record through `GET /api/dashboard` using the same header for the compatibility API. The server stores only the key's SHA-256 digest as the B2 object identifier (`snapshots/<digest>.json`); it never stores the raw API key. A valid key without a prior POS sync receives `404 No POS sync found for this API key`.

Authenticated owner sessions use `/api/account/stores` to read and link only their own claimed café snapshots. The raw POS key is never returned by account endpoints. The health endpoint reports configured storage/account readiness without revealing secrets.

The Staff Activity page accepts an optional `snapshot.staff` object with `attendance` (clock-in/out records), `activity` (staff events), and `permissions.onShift` / `permissions.offShift` (arrays of allowed actions). The API allowlists and bounds those fields before storage. Existing POS snapshots without `staff` continue to work and render an honest empty state. The POS sync producer must include the optional staff data for it to appear.

## Render

Use the existing Render web service connected to this repository and set its root directory to the repository root (or leave it blank), with `npm install` as the build command and `npm start` as the start command. Keep the existing B2 snapshot-storage settings and set a stable `OWNER_SESSION_SECRET` before verifying production account registration and POS synchronization. Check `/api/health` for `storageReady: true`, `accountStorageReady: true`, and `accountsReady: true`; health output does not expose credentials.

## Tests

Run `npm test`. Integration tests use synthetic API keys and a local S3-compatible mock; they do not contact Backblaze or Render. Coverage includes encrypted B2-backed registration/login/recovery, café isolation, account deletion/claim release, POS lock state, snapshot persistence, and revenue-history date handling.
