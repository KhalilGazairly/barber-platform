import * as path from 'path';
import { ApiEnv, loadApiEnv } from '@barber/configuration';

export const ENV = Symbol('ENV');

let cached: ApiEnv | undefined;

/** Loads .env (development only convenience) then validates the environment. */
export function getEnv(): ApiEnv {
  if (cached) return cached;
  if (process.env.NODE_ENV !== 'production') {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('dotenv').config({ path: path.resolve(__dirname, '../../../../.env') });
  }
  cached = loadApiEnv(process.env);
  return cached;
}

/** Test helper: forget the cached environment. */
export function resetEnvCache(): void {
  cached = undefined;
}
