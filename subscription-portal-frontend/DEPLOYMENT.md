# Subscription Portal Deployment Guide

This document outlines the standard operating procedure for deploying the Subscription Portal's backend and frontend to Google Cloud.

## 1. Backend (Google Cloud Functions)

The backend is built as an Express.js application exported as a serverless Google Cloud Function.

### Prerequisites
- Google Cloud CLI (`gcloud`) installed and authenticated.
- Ensure the `subscription-portal-backend` directory has a valid `.env.yaml` file for deployment.

### Deployment Steps
1. Navigate to the backend directory:
   ```bash
   cd "Cloud Functions/subscription-portal-backend"
   ```
2. Authenticate with Google Cloud (if your session has expired):
   ```bash
   gcloud auth login
   ```
3. Run the deployment command. We deploy to **Node.js 22** (or latest) in the `us-central1` region:
   ```bash
   gcloud functions deploy subscription-portal-api --gen2 --runtime nodejs22 --trigger-http --allow-unauthenticated --entry-point subscriptionPortalApi --env-vars-file .env.yaml --region us-central1 --project solar-century-480005-h5 --cpu=1 --memory=1Gi --concurrency=20 --min-instances=1
   ```
   *(Note: Ensure you do NOT include the `PORT` variable in `.env.yaml`, as it is reserved by Google Cloud).*

   Performance flags (keep these on every deploy, otherwise the API becomes slow):
   - `--concurrency=20`: one instance serves up to 20 requests at once. With the old default of 1, every parallel call from the portal started its own instance with its own cold start.
   - `--cpu=1`: needed for concurrency above 1, and makes cold starts faster.
   - `--min-instances=1`: keeps one instance always warm so users don't wait for a cold start. This adds a small monthly idle cost; remove it if cost matters more than speed.

4. Once finished, Google Cloud will provide a deployed URL (e.g., `https://subscription-portal-api-733wloy6qq-uc.a.run.app`). Save this URL.

---

## 2. Frontend (Google App Engine)

The frontend is a Vite + React application served via Google App Engine standard environment.

### Prerequisites
- The backend Cloud Function URL (obtained from Step 1).
- An `app.yaml` file located in the root of the frontend folder containing:
  ```yaml
  runtime: nodejs22
  service: subscription-portal

  handlers:
    - url: /(.*\..+)$
      static_files: dist/\1
      upload: dist/(.*\..+)$
    - url: /.*
      static_files: dist/index.html
      upload: dist/index.html
  ```

### Deployment Steps
1. Navigate to the frontend directory:
   ```bash
   cd "Web apps/subscription-portal-frontend"
   ```
2. No URL change is needed. `src/config.js` picks the backend URL by itself:
   - `npm run dev` uses the local backend `http://localhost:5002/api`.
   - `npm run build` uses the live backend `https://subscription-portal-api-733wloy6qq-uc.a.run.app/api`.

   If the backend Cloud Function URL ever changes, update `PRODUCTION_API_URL` in `src/config.js` once.
3. Build the production application bundle:
   ```bash
   npm run build
   ```
4. Deploy the `dist/` bundle to App Engine:
   ```bash
   gcloud app deploy --project solar-century-480005-h5
   ```
5. Confirm the deployment. Your app will be live at:
   `https://subscription-portal-dot-solar-century-480005-h5.el.r.appspot.com`

---

## Setting up a Custom Domain (Optional)
To replace the default `solar-century-480005-h5` URL with your own domain (e.g., `portal.hexaennea.com`):
1. Go to the [Google Cloud Console](https://console.cloud.google.com).
2. Navigate to **App Engine > Settings > Custom Domains**.
3. Add your domain and update your DNS records with your registrar according to Google's instructions.
