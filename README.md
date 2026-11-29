# Airavoto Owner Cloud Dashboard

Separate owner dashboard for Airavoto Gaming POS.

## Local run

From the repository root, install dependencies and start the service:

```powershell
npm install
npm start
```

Open `http://localhost:10000`. When B2 settings are absent outside Render/production, development uses `data/snapshot.json`. This file-based adapter is for local development only; production never writes snapshots to the service filesystem.

## Production storage: Backblaze B2

Create a **private** B2 bucket and a dedicated, bucket-restricted S3-compatible application key with read and write access. Do not use the account password or master application key. The key must be able to read and write files in the selected bucket. Copy the bucket's S3 endpoint and region from Backblaze.

Add these environment variables to the existing Render web service:

| Variable | Value |
| --- | --- |
| `B2_ENDPOINT` | The bucket's HTTPS S3 endpoint, e.g. `https://s3.<region>.backblazeb2.com` |
| `B2_REGION` | The matching B2 region, e.g. `us-west-004` |
| `B2_BUCKET` | The exact private bucket name |
| `B2_KEY_ID` | The scoped B2 application key ID |
| `B2_APPLICATION_KEY` | The scoped B2 application key secret |

Do not put credentials in source control, chat, or client-side settings. Render should hold these values as encrypted environment variables. If B2 is unconfigured in production, the API reports storage unavailable and does not silently use ephemeral local files.

## POS API contract

The POS sends a sanitized snapshot to `POST /api/sync` with the API key in the `X-Airavoto-API-Key` header. The dashboard reads the latest record through `GET /api/dashboard` using the same header. For compatibility, the server still accepts the existing query-string/body key forms, but the dashboard UI now uses the header. The server stores only the key's SHA-256 digest as the B2 object identifier (`snapshots/<digest>.json`); it never stores the raw API key. A valid key without a prior POS sync receives `404 No POS sync found for this API key`.

The backend preserves the POS snapshot's cafe, totals, active, inventory, membership, retention, and device-category summaries. The `/api/health` endpoint reports the configured storage mode and readiness without revealing secrets.

The Staff Activity page accepts an optional `snapshot.staff` object with `attendance` (clock-in/out records), `activity` (staff events), and `permissions.onShift` / `permissions.offShift` (arrays of allowed actions). The API allowlists and bounds those fields before storage. Existing POS snapshots without `staff` continue to work and render an honest empty state. This dashboard repository does not create clock-in/out records or define POS access rules; the POS sync producer must include the optional staff data for it to appear.

Example optional payload:

```json
{
  "staff": {
    "attendance": [{ "name": "Staff member", "role": "Operator", "clockInAt": "2026-11-29T09:00:00+05:30", "clockOutAt": null, "status": "On shift" }],
    "activity": [{ "staffName": "Staff member", "action": "Updated inventory", "details": "Item stock changed", "createdAt": "2026-11-29T09:12:00+05:30" }],
    "permissions": { "onShift": ["View sessions"], "offShift": ["View personal schedule"] }
  }
}
```

## Render

Use the existing Render web service connected to this repository and set its root directory to the repository root (or leave it blank), with `npm install` as the build command and `npm start` as the start command. Set all five B2 environment variables above before verifying a production sync. The service does not require PostgreSQL.

## Tests

Run `npm test`. Integration tests use synthetic API keys and a local S3-compatible mock; they do not contact Backblaze or use production credentials.
