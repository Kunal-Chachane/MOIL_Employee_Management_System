# MOIL Employee 360 — Setup, Environment & Deployment Guide

## 1. Automated Setup Status
- **Firebase Firestore & Google Authentication**: Connected (`firebase-applet-config.json`).
- **Firestore Security Rules**: Deployed (`firestore.rules`). Please review and customize before sharing broadly.
- **Initial Admin**: `kunalchachane59@gmail.com` (verified Google sign-in).
- **Default Feedback Form & Reminder Settings**: Auto-created on first Admin sign-in (`default_moil_standard`, 24/48/72-hour schedule).
- **Excel Import Automation**: Importing your workbook's `Completed Training Details` worksheet automatically creates normalized employees, training programmes, training records, permanent non-sensitive QR codes, and (when checked) unique training feedback QR links and SMS queue entries.

## 2. Environment Variables (`Settings > Secrets`)
Never prefix private credentials with `VITE_`. Add them strictly as server-side secrets:

| Variable | Purpose |
| :--- | :--- |
| `SMS_PROVIDER` | `msg91` (India DLT) or `twilio` |
| `MSG91_AUTH_KEY` | MSG91 API Auth Key |
| `MSG91_SENDER_ID` | Approved 6-character DLT Sender ID |
| `MSG91_DLT_ENTITY_ID` | Indian DLT Principal Entity ID |
| `MSG91_DLT_TEMPLATE_ID` | Approved DLT Template ID |
| `TWILIO_ACCOUNT_SID` | Twilio Account SID (if using Twilio) |
| `TWILIO_AUTH_TOKEN` | Twilio Auth Token |
| `TWILIO_PHONE_NUMBER` | Twilio Sending Number |
| `SURVEYMONKEY_CLIENT_ID` | SurveyMonkey OAuth App Client ID |
| `SURVEYMONKEY_CLIENT_SECRET` | SurveyMonkey OAuth App Client Secret |
| `SURVEYMONKEY_WEBHOOK_SECRET` | HMAC-SHA1 Secret for `/api/webhooks/surveymonkey` |
| `QR_TOKEN_SECRET` | Optional HMAC signing secret for QR tokens |
| `CRON_JOB_SECRET` | Optional bearer secret for server-side scheduled SMS reminder sweeps |

## 3. SurveyMonkey OAuth Callback URLs
Configure both URLs in the SurveyMonkey Developer Portal:
- **Development**: `https://ais-dev-3sdccep24pqglmodrzl5ww-38460575181.asia-southeast1.run.app/auth/callback`
- **Shared / Production**: `https://ais-pre-3sdccep24pqglmodrzl5ww-38460575181.asia-southeast1.run.app/auth/callback`
- **Webhook Endpoint**: `https://ais-pre-3sdccep24pqglmodrzl5ww-38460575181.asia-southeast1.run.app/api/webhooks/surveymonkey`

## 4. Build & Deployment
```bash
npm install
npm run build
npm run start
```

## 5. Verification Checklist
1. Sign in with `kunalchachane59@gmail.com` to receive Admin access.
2. Open **Import Excel** and upload your `.xlsx` workbook containing **Completed Training Details** (or download the blank 26-column template first).
3. Verify leading zeros in `Emp No.` and `Mobile Number`, duplicate employee handling, KPIs, mine map markers, and heat maps.
4. Scan or verify a permanent employee QR token (`/?scan=<token>`) and a training-specific feedback QR link (`/?feedback=<requestId>`).
5. Confirm duplicate feedback submission is blocked unless reopened by an Admin, and verify CSV/Excel/PDF exports reflect live updates.
6. Test **SMS Notifications** and **SurveyMonkey Integration** after adding real credentials in **Settings > Secrets**.
