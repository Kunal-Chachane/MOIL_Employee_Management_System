# Deploying MOIL Employee 360 to Vercel

This project is pre-configured for **Vercel** (Vite React frontend + serverless Express API via `api/index.ts`).

## 1. Push to GitHub
Push this repository to a GitHub repository.

## 2. Import into Vercel
1. Go to [vercel.com/new](https://vercel.com/new) and import your GitHub repo.
2. Vercel auto-detects `vercel.json`:
   - **Framework Preset:** Vite
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
   - **Serverless API:** `api/index.ts` handles `/api/*` and `/auth/callback`
3. Click **Deploy**.

## 3. Authorize Your Vercel Domain in Firebase (Required for Google Sign-In)
1. Open **Firebase Console → Project `atlantean-terra-l3zd3` → Authentication → Settings → Authorized domains**.
2. Click **Add domain** and enter your Vercel domain (e.g. `your-app.vercel.app`, and any custom domain).
3. Without this step, Google login on Vercel will show `auth/unauthorized-domain`.

## 4. Optional Environment Variables (Vercel → Settings → Environment Variables)
Leave blank if you are not using those integrations yet—core features (employees, Excel import/reset, QR codes, maps, analytics, feedback forms, PDF certificates & reports) work immediately via Firebase.

- `APP_URL` — your production URL (auto-detected from Vercel if omitted)
- `SESSION_SECRET` — random 32+ char string so SurveyMonkey OAuth sessions stay signed across cold starts
- `QR_TOKEN_SECRET` — optional 16+ char HMAC secret for QR signatures
- `SMS_PROVIDER` — `msg91` or `twilio`
  - MSG91: `MSG91_AUTH_KEY`, `MSG91_SENDER_ID`, `MSG91_DLT_ENTITY_ID`, `MSG91_DLT_TEMPLATE_ID`
  - Twilio: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`
- `EMAIL_PROVIDER` — `resend` or `sendgrid`
  - `EMAIL_FROM`, `RESEND_API_KEY` or `SENDGRID_API_KEY`
- `CRON_JOB_SECRET` — optional bearer key for `POST /api/sms/cron-check`
- `SURVEYMONKEY_CLIENT_ID`, `SURVEYMONKEY_CLIENT_SECRET`, `SURVEYMONKEY_WEBHOOK_SECRET`
  - Set SurveyMonkey OAuth redirect URI to: `https://<your-domain>.vercel.app/auth/callback`
  - Set SurveyMonkey webhook URL to: `https://<your-domain>.vercel.app/api/webhooks/surveymonkey`

Redeploy after adding environment variables.
