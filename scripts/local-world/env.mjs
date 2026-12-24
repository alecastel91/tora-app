// The local test world: where it lives, its ports, and the COMPLETE environment
// its servers get. Nothing is inherited from the shell or from an .env file
// (guard.cjs switches dotenv off), so no real key or database can slip in.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const APP = path.resolve(HERE, '../..');
export const BACKEND = path.resolve(APP, '../tora-backend');
export const DATA = path.join(APP, '.local-world'); // git-ignored
export const PORTS = { app: 3102, api: 5102, fakes: 5103, pg: 5434 };
export const APP_URL = `http://localhost:${PORTS.app}`;
export const API_URL = `http://localhost:${PORTS.api}/api`;
export const FAKES_URL = `http://localhost:${PORTS.fakes}`;
export const API_KEY = 'local-world-only';
export const PASSWORD = 'demo1234';
export const dbUrl = (name) => `postgresql://tora@localhost:${PORTS.pg}/${name}`;

const shell = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR || '/tmp', LANG: 'en_US.UTF-8' };
export const serverEnv = (db = 'tora') => ({
  ...shell,
  NODE_ENV: 'development',
  NODE_OPTIONS: `--require ${JSON.stringify(path.join(HERE, 'guard.cjs'))}`,
  LOCAL_WORLD_LOG: path.join(DATA, 'blocked.log'),
  CHECKPOINT_DISABLE: '1', // Prisma's update check
  PORT: String(PORTS.api),
  DATABASE_URL: dbUrl(db),
  DIRECT_URL: dbUrl(db),
  JWT_SECRET: 'local-world-secret',
  INVITATION_API_KEY: API_KEY,
  CORS_ORIGINS: APP_URL,
  FRONTEND_URL: APP_URL,
  TORA_APP_URL: APP_URL,
  // TORA_ACCESS_OPEN stays unset, so an account can be profile-only (the sweep's
  // pre-launch pages); every seeded account has full access of its own.
  // Storage, realtime and email answer from fakes.mjs; Stripe, Claude, DeepL,
  // web push, Expo and Sentry have no key, so the backend keeps them off.
  SUPABASE_URL: FAKES_URL,
  SUPABASE_ANON_KEY: 'local',
  SUPABASE_SERVICE_ROLE_KEY: 'local',
  RESEND_API_KEY: 're_local',
  RESEND_BASE_URL: FAKES_URL,
});
// Set, even when empty: Vite lets these win over the .env files.
export const appEnv = {
  ...shell,
  VITE_API_URL: API_URL,
  VITE_SUPABASE_URL: FAKES_URL,
  VITE_SUPABASE_ANON_KEY: 'local',
  VITE_APPLY_URL: `${FAKES_URL}/apply`,
  VITE_PUBLIC_SITE_URL: FAKES_URL,
  VITE_STRIPE_PUBLISHABLE_KEY: '',
  VITE_SENTRY_DSN: '',
  VITE_TORA_ENV: '',
};
