# Apex Bridge server

Backend for the Apex Bridge app. It covers spec stage 2 (the working app) and the safety rules from section 8.
It runs on Node >= 22.13 (built-in `node:sqlite`). AI goes through Codex: `src/ai-runner.mjs` (systemd `apex-ai`, 127.0.0.1:8792) runs `codex exec` with a JSON schema as the user logged in to Codex. The Anthropic SDK remains an optional provider.

Each integration falls back to a mock when its credentials are missing. Without any credentials the server runs end to end on the app's demo data.

    npm install
    DEV_LOGIN=1 npm start        # http://127.0.0.1:8791/health
    npm test

## What is implemented

| Spec | Where |
|---|---|
| Google sign-in limited to @apexlocallabs.com, immediate revocation | `src/auth.mjs` |
| GHL v2: contacts, calendar, tasks, notes, SMS, call transcripts | `src/ghl.mjs` (with a mock) |
| GHL webhooks: signature, dedupe, calls, inbound SMS, STOP / DND, calendar changes | `src/webhooks.mjs` |
| Call summary, outcome and next step; promises without a quote from the transcript are dropped | `src/ai.mjs` |
| Nothing goes to the CRM until the person confirms the summary (note and task) | `service.confirmCall` |
| SMS reply drafts; only the person sends | `service.drafts` / `sendSms` |
| STOP cancels every scheduled message; sending is blocked afterwards | `src/guard.mjs` |
| Safe mode: only "Test Test" can be called or texted; SMS off until A2P is approved | `src/guard.mjs` |
| Free/busy from the work calendar plus personal calendars; a failed calendar counts as busy | `src/gcal.mjs`, `src/schedule.mjs` |
| Reminders move out of busy blocks; client-facing times become conflicts with a suggested slot | `src/schedule.mjs` |
| Push notifications for reminders, missed calls, new SMS and ready summaries | `src/webpush.mjs` |
| Touch and consent journal, GHL ID map, job queue with retries | `src/db.mjs` |

## API (Bearer token)

`GET /api/day` returns the whole day in the same shape the app uses (`contacts, events, promises, sms, calls, busy, conflicts, queue`).
The other endpoints are `POST /api/calls`, `POST /api/calls/:id/confirm`, `POST /api/tasks/:contactId/:taskId/done`,
`GET|POST /api/sms/:contactId`, `GET /api/sms/:contactId/drafts`, `POST /api/sms/:contactId/schedule`,
`POST /api/push/subscribe`, `POST /api/push/test`, `GET /auth/google` and `POST /webhooks/ghl`.

## Sign-in before Google OAuth is set up

On the server, `sudo /opt/apex-bridge/server/deploy/link.sh justin@apexlocallabs.com 72` prints a one-time link (single use, valid up to 72 h).
```

Revoke access (ends sessions at once, new links stop working):

```
sudo /opt/apex-bridge/server/deploy/revoke.sh someone@apexlocallabs.com
Opening it on the phone signs the app in. In mock mode (no `GHL_TOKEN`) the app can also use a dev sign-in.

## Needed from the client to go live

1. A GHL Private Integration token, the location ID, Justin's user ID and calendar ID, and the work number.
2. The webhook URL `${PUBLIC_URL}/webhooks/ghl` registered in GHL (InboundMessage, OutboundMessage, Appointment*, Task*, ContactDndUpdate).
3. A Google Workspace OAuth client with the redirect `${PUBLIC_URL}/auth/google/callback`, and personal calendars shared as free/busy.
4. A2P approval (then `SMS_ENABLED=1`). After testing on "Test Test", `SAFE_MODE=0`.

On day one, check the GHL endpoint shapes against the live account, especially transcription and conversations search.
