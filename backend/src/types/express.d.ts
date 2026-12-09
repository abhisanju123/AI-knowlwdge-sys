import type { Principal } from '../modules/auth/auth.types.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by the `authenticate` middleware; absent on public routes. */
      principal?: Principal;
    }
  }
}
