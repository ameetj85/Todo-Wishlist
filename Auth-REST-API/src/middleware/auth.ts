import type { NextFunction, Request, Response } from 'express';
import type { User } from '@prisma/client';
import { prisma } from '../db/prisma';
import { hashAccessToken, isAccessToken } from '../utils/accessTokens';
import { toSqliteDate } from '../utils/dates';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  isVerified: boolean;
  isAdmin: boolean;
}

// last_used_at is only rewritten when it is older than this, so busy clients
// don't cause a database write on every request.
const LAST_USED_UPDATE_INTERVAL_MS = 5 * 60_000;

function bearerToken(req: Request): string | null {
  const authHeader = req.headers['authorization'];
  return authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
}

function toAuthUser(user: User): AuthUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isVerified: !!user.isVerified,
    isAdmin: !!user.isAdmin,
  };
}

async function authenticateSession(req: Request, res: Response, next: NextFunction, token: string) {
  const session = await prisma.session.findFirst({
    where: {
      token,
      expiresAt: { gt: toSqliteDate(Date.now()) },
    },
    include: { user: true },
  });

  if (!session) {
    return res.status(401).json({ error: 'Invalid or expired session token' });
  }

  req.user      = toAuthUser(session.user);
  req.authKind  = 'session';
  req.sessionId = session.id;
  req.token     = token;

  next();
}

/**
 * Login sessions only. Used for account and admin routes (log out, sessions,
 * change password, managing access tokens, admin console), so a leaked personal
 * access token can't take over the account or mint more tokens.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = bearerToken(req);

  if (!token) {
    return res.status(401).json({ error: 'Missing authorization token' });
  }
  if (isAccessToken(token)) {
    return res
      .status(403)
      .json({ error: 'Personal access tokens cannot be used here; sign in instead', code: 'SESSION_REQUIRED' });
  }

  return authenticateSession(req, res, next, token);
}

/**
 * A login session or a personal access token. Used for the user's own data:
 * wishlist, todos and /me.
 */
export async function requireUserAuth(req: Request, res: Response, next: NextFunction) {
  const token = bearerToken(req);

  if (!token) {
    return res.status(401).json({ error: 'Missing authorization token' });
  }
  if (!isAccessToken(token)) {
    return authenticateSession(req, res, next, token);
  }

  const now = Date.now();
  const nowSql = toSqliteDate(now);
  const accessToken = await prisma.accessToken.findFirst({
    where: {
      tokenHash: hashAccessToken(token),
      OR: [{ expiresAt: null }, { expiresAt: { gt: nowSql } }],
    },
    include: { user: true },
  });

  if (!accessToken) {
    return res.status(401).json({ error: 'Invalid, expired or revoked access token' });
  }

  const lastUsed = accessToken.lastUsedAt ? Date.parse(accessToken.lastUsedAt.replace(' ', 'T') + 'Z') : 0;
  if (now - lastUsed > LAST_USED_UPDATE_INTERVAL_MS) {
    // Best effort: a failed bookkeeping write must not fail the request.
    await prisma.accessToken
      .update({ where: { id: accessToken.id }, data: { lastUsedAt: nowSql } })
      .catch(() => {});
  }

  req.user          = toAuthUser(accessToken.user);
  req.authKind      = 'access_token';
  req.accessTokenId = accessToken.id;
  req.token         = token;

  next();
}
