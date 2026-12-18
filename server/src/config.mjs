// All configuration comes from the environment (see .env.example).
// Every integration has a mock fallback so the server runs end-to-end without credentials.
const env = process.env;
const list = v => (v || '').split(',').map(s => s.trim()).filter(Boolean);

export const config = {
  port: Number(env.PORT || 8791),
  host: env.HOST || '127.0.0.1',
  dbPath: env.DB_PATH || new URL('../data/apex.db', import.meta.url).pathname,
  publicUrl: (env.PUBLIC_URL || 'http://localhost:8791').replace(/\/$/, ''),
  appOrigins: list(env.APP_ORIGINS || 'https://barthezslavik.github.io,http://localhost:8766'),
  appUrl: env.APP_URL || 'https://barthezslavik.github.io/apex-pwa/',

  // Spec section 8: until go-live only contacts named "Test Test" may be called or messaged.
  safeMode: env.SAFE_MODE !== '0',
  testContactName: env.TEST_CONTACT_NAME || 'Test Test',
  // SMS from the local number only after A2P approval (spec section 3).
  smsEnabled: env.SMS_ENABLED === '1',

  auth: {
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET || '',
    domain: env.ALLOWED_DOMAIN || 'apexlocallabs.com',
    sessionDays: Number(env.SESSION_DAYS || 30),
    devLogin: env.DEV_LOGIN === '1', // only for local development / mock mode
  },

  ghl: {
    token: env.GHL_TOKEN || '',              // Private Integration token
    locationId: env.GHL_LOCATION_ID || '',
    userId: env.GHL_USER_ID || '',           // Justin's GHL user (calendar + task assignee)
    calendarId: env.GHL_CALENDAR_ID || '',
    baseUrl: env.GHL_BASE_URL || 'https://services.leadconnectorhq.com',
    webhookPublicKey: (env.GHL_WEBHOOK_PUBLIC_KEY || '').replace(/\\n/g, '\n'),
    workNumber: env.GHL_WORK_NUMBER || '',
  },

  google: {
    extraCalendars: list(env.GOOGLE_EXTRA_CALENDARS), // personal calendars shared as free/busy
  },

  // QA films: summaries and retries in seconds instead of minutes (never in production)
  jobs: env.QA_FAST === '1' ? { summarizeDelay: 0, retryMs: 1500, maxAttempts: 2, tickMs: 1000 } : { summarizeDelay: 60e3, retryMs: 60e3, maxAttempts: 8, tickMs: 15e3 },
  ai: {
    provider: env.AI_PROVIDER || 'codex',            // codex (local runner) | anthropic
    runnerUrl: env.AI_RUNNER_URL || '',              // e.g. http://127.0.0.1:8792
    runnerToken: env.AI_RUNNER_TOKEN || '',
    model: env.AI_MODEL || 'claude-opus-5-5',        // anthropic provider only
    enabled: Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.AI_ENABLED === '1'),
  },

  push: {
    vapidPublic: env.VAPID_PUBLIC || '',
    vapidPrivate: env.VAPID_PRIVATE || '',
    subject: env.VAPID_SUBJECT || 'https://barthezslavik.github.io/apex-pwa/',
  },

  tz: env.TZ_DEFAULT || 'America/Chicago',
};

export const mock = {
  ghl: !config.ghl.token,
  google: !config.auth.googleClientId,
  ai: !(config.ai.runnerUrl || (config.ai.provider === 'anthropic' && config.ai.enabled)),
};
