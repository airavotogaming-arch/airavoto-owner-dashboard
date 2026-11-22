# Airavoto Owner Cloud Dashboard

Separate white-purple cyberpunk owner dashboard for Airavoto Gaming POS.

## Local run

From the repository root:

```powershell
node owner-dashboard/server.mjs
```

Open `http://localhost:10000`.

For durable Render storage, set `DATABASE_URL` to a Postgres connection string. Without it, local development uses `owner-dashboard/data/snapshot.json`; Render's ephemeral filesystem should not be used for production snapshots.

## Render

Create a Web Service connected to this repository.

- Root Directory: `owner-dashboard`
- Build Command: leave empty
- Start Command: `npm start`
- Environment variable: `DATABASE_URL` (Render Postgres)

The POS sends a sanitized summary to `POST /api/sync` with `X-Airavoto-API-Key`. The dashboard reads it through `GET /api/dashboard?apiKey=...`. The server stores only a SHA-256 hash of the API key.
