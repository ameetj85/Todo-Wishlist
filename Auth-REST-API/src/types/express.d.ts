import type { AuthUser } from '../middleware/auth';

declare global {
  namespace Express {
    interface Request {
      // Set by requireAuth / requireUserAuth; only read on routes mounted behind them.
      user: AuthUser;
      // 'session' for a login session, 'access_token' for a personal access token.
      authKind: 'session' | 'access_token';
      // Set for sessions only.
      sessionId: string;
      token: string;
      // Set for personal access tokens only.
      accessTokenId?: string;
    }
  }
}

export {};
