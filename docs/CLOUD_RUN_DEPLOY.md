# Cloud Run Deployment Commands (Do NOT run until Blaze + Part B approval)

> These commands are prepared for reference only. Replace `<PROJECT_ID>`, `<REGION>`, and placeholder URLs/secrets with your real values when ready.

## 1. Authenticate & Select Project
```bash
gcloud auth login
gcloud config set project test-project-5ddf0
```

## 2. Enable Required APIs (once)
```bash
gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  cloudbuild.googleapis.com \
  secretmanager.googleapis.com
```

## 3. Store Server Secrets in Secret Manager (never commit `.env`)
```bash
printf '%s' 'YOUR_GEMINI_API_KEY' | gcloud secrets create GEMINI_API_KEY --data-file=-
printf '%s' 'YOUR_WHATSAPP_APP_SECRET' | gcloud secrets create WHATSAPP_APP_SECRET --data-file=-
printf '%s' 'YOUR_WHATSAPP_VERIFY_TOKEN' | gcloud secrets create WHATSAPP_VERIFY_TOKEN --data-file=-
# Optional if using standalone reCAPTCHA v3 instead of Firebase App Check:
# printf '%s' 'YOUR_RECAPTCHA_SECRET_KEY' | gcloud secrets create RECAPTCHA_SECRET_KEY --data-file=-
# Optional if live Meta WhatsApp Cloud API sending is enabled:
# printf '%s' 'YOUR_WHATSAPP_TOKEN' | gcloud secrets create WHATSAPP_TOKEN --data-file=-
```

## 4. Build & Deploy Container to Cloud Run (`asia-south1`)
```bash
REGION="asia-south1"
SERVICE="four-u-education"
PROJECT_ID="test-project-5ddf0"
PROJECT_NUMBER="786518296539"

gcloud builds submit \
  --tag "${REGION}-docker.pkg.dev/${PROJECT_ID}/cloud-run-source-deploy/${SERVICE}:latest" \
  .

gcloud run deploy "${SERVICE}" \
  --image "${REGION}-docker.pkg.dev/${PROJECT_ID}/cloud-run-source-deploy/${SERVICE}:latest" \
  --region "${REGION}" \
  --platform managed \
  --allow-unauthenticated \
  --port 8080 \
  --min-instances 0 \
  --max-instances 5 \
  --memory 512Mi \
  --set-env-vars "NODE_ENV=production,FIREBASE_PROJECT_ID=${PROJECT_ID},FIREBASE_PROJECT_NUMBER=${PROJECT_NUMBER},FIREBASE_DATABASE_ID=(default),FIREBASE_STORAGE_BUCKET=${PROJECT_ID}.firebasestorage.app,KYC_BUCKET=${PROJECT_ID}.firebasestorage.app,APP_CHECK_ENFORCE=true,APP_URL=https://4ueducation.com,ALLOWED_ORIGIN=https://4ueducation.com,https://www.4ueducation.com" \
  --set-secrets "GEMINI_API_KEY=GEMINI_API_KEY:latest,WHATSAPP_APP_SECRET=WHATSAPP_APP_SECRET:latest,WHATSAPP_VERIFY_TOKEN=WHATSAPP_VERIFY_TOKEN:latest"
```

> **Note on comma-separated `ALLOWED_ORIGIN`:** With `gcloud`, use an alternate delimiter (`^|^`) when an env var value contains commas:
> ```bash
> --set-env-vars "^|^NODE_ENV=production|ALLOWED_ORIGIN=https://4ueducation.com,https://www.4ueducation.com|APP_URL=https://4ueducation.com|APP_CHECK_ENFORCE=true"
> ```

## 5. Custom Domain Mapping
```bash
gcloud beta run domain-mappings create \
  --service "${SERVICE}" \
  --domain 4ueducation.com \
  --region "${REGION}"
```
Add the DNS records displayed by Cloud Run in your domain registrar, then add `https://4ueducation.com` and `https://www.4ueducation.com` to:
- **Firebase Console → Authentication → Settings → Authorized domains**
- **reCAPTCHA / Firebase App Check** allowed domains
- **`ALLOWED_ORIGIN`** on Cloud Run

## 6. Post-Deploy Checks
- `GET https://4ueducation.com/` returns `200` and renders the SPA.
- `GET https://4ueducation.com/api/geo` returns JSON `{ ok: true, country: "..." }`.
- `POST https://4ueducation.com/api/ai/recommend` returns `404`.
- `POST https://4ueducation.com/api/v1/leads/ingest` without App Check/reCAPTCHA token returns `403`.
- Blocked `Origin` header returns `403`.
