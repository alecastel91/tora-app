// Local dev, or the local test world when it runs the sweep (npm run sweep).
import * as world from '../local-world/env.mjs';

const LOCAL = process.env.TORA_LOCAL_WORLD;
export const APP_URL = LOCAL ? world.APP_URL : 'http://localhost:3002';
export const API_URL = LOCAL ? world.API_URL : 'http://localhost:5002/api';
