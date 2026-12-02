import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import type { AccessToken } from '@prisma/client';
import { prisma } from '../db/prisma';
import { requireAuth } from '../middleware/auth';
import { generateAccessToken } from '../utils/accessTokens';
import { toSqliteDate } from '../utils/dates';

// Personal access tokens. Managing them needs a login session (requireAuth),
// never an access token, so a leaked token can't create more of itself.
const router = express.Router();
router.use(requireAuth);

const MAX_ACTIVE_TOKENS = 20;
const MAX_NAME_LENGTH = 100;
// Allowed lifetimes in days; null = never expires.
const EXPIRY_CHOICES: (number | null)[] = [7, 30, 90, 365, null];
const DEFAULT_EXPIRY_DAYS = 90;

function toAccessTokenResponse(row: AccessToken) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    created_at: row.createdAt,
    expires_at: row.expiresAt,
    last_used_at: row.lastUsedAt,
  };
}

function activeWhere(userId: string) {
  return {
    userId,
    OR: [{ expiresAt: null }, { expiresAt: { gt: toSqliteDate(Date.now()) } }],
  };
}

router.get('/', async (req, res) => {
  const tokens = await prisma.accessToken.findMany({
    where: activeWhere(req.user.id),
    orderBy: { createdAt: 'desc' },
  });
  return res.json({ tokens: tokens.map(toAccessTokenResponse) });
});

router.post('/', async (req, res) => {
  const { name, expires_in_days } = req.body ?? {};

  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  if (name.trim().length > MAX_NAME_LENGTH) {
    return res.status(400).json({ error: `name must be at most ${MAX_NAME_LENGTH} characters` });
  }

  const days = expires_in_days === undefined ? DEFAULT_EXPIRY_DAYS : expires_in_days;
  if (!EXPIRY_CHOICES.includes(days)) {
    return res.status(400).json({ error: 'expires_in_days must be one of 7, 30, 90, 365 or null (never)' });
  }

  const activeCount = await prisma.accessToken.count({ where: activeWhere(req.user.id) });
  if (activeCount >= MAX_ACTIVE_TOKENS) {
    return res
      .status(400)
      .json({ error: `You can have at most ${MAX_ACTIVE_TOKENS} access tokens. Revoke one first.` });
  }

  const { token, tokenHash, prefix } = generateAccessToken();
  const created = await prisma.accessToken.create({
    data: {
      id: uuidv4(),
      userId: req.user.id,
      name: name.trim(),
      tokenHash,
      prefix,
      createdAt: toSqliteDate(Date.now()),
      expiresAt: days === null ? null : toSqliteDate(Date.now() + days * 86_400_000),
    },
  });

  // The only time the token itself is returned. It can't be recovered later.
  return res.status(201).json({ token, access_token: toAccessTokenResponse(created) });
});

router.delete('/:id', async (req, res) => {
  const result = await prisma.accessToken.deleteMany({
    where: { id: String(req.params.id), userId: req.user.id },
  });

  if (result.count === 0) {
    return res.status(404).json({ error: 'Access token not found' });
  }
  return res.json({ message: 'Access token revoked' });
});

export default router;
