// Backend URL is picked from how the app is run, so it never has to be changed by hand:
//   npm run dev   -> local backend (run `npm run dev` in subscription-portal-backend)
//   npm run build -> live Cloud Function backend (used by `gcloud app deploy`)
// VITE_API_URL in .env is no longer read.
const LOCAL_API_URL = 'http://localhost:5002/api';
const PRODUCTION_API_URL = 'https://subscription-portal-api-733wloy6qq-uc.a.run.app/api';

export const API_URL = import.meta.env.DEV ? LOCAL_API_URL : PRODUCTION_API_URL;
export const APP_VERSION = '1.0.0';
