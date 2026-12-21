import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isMissingDatabaseUrlError,
  resolveMissingDatabaseNoticeFromHealth,
} from './authOtpLogic';

test('isMissingDatabaseUrlError detects Neon and Worker missing DATABASE_URL errors', () => {
  assert.equal(
    isMissingDatabaseUrlError(
      'DATABASE_URL environment variable is not configured. Set DATABASE_URL in server environment variables to connect to Neon PostgreSQL.'
    ),
    true
  );
  assert.equal(
    isMissingDatabaseUrlError(
      'DATABASE_URL is not configured in server environment variables. Add DATABASE_URL in Cloudflare Pages/Worker Settings -> Environment Variables.'
    ),
    true
  );
  assert.equal(isMissingDatabaseUrlError('Missing DATABASE_URL on server'), true);
});

test('isMissingDatabaseUrlError returns false for regular auth or unrelated errors', () => {
  assert.equal(isMissingDatabaseUrlError(null), false);
  assert.equal(isMissingDatabaseUrlError(''), false);
  assert.equal(isMissingDatabaseUrlError('Invalid email or password.'), false);
  assert.equal(
    isMissingDatabaseUrlError('An account with this email already exists. Please sign in instead.'),
    false
  );
  assert.equal(isMissingDatabaseUrlError('Connection timed out'), false);
});

test('resolveMissingDatabaseNoticeFromHealth returns null when Neon PostgreSQL is healthy', () => {
  assert.equal(
    resolveMissingDatabaseNoticeFromHealth({
      ok: true,
      status: 'healthy',
      database: 'neon_postgresql',
      dbName: 'neondb',
    }),
    null
  );
});

test('resolveMissingDatabaseNoticeFromHealth returns notice only when DATABASE_URL is explicitly missing', () => {
  const errMsg =
    'DATABASE_URL environment variable is not configured. Set DATABASE_URL in server environment variables to connect to Neon PostgreSQL.';
  assert.equal(
    resolveMissingDatabaseNoticeFromHealth({
      ok: false,
      status: 'database_unavailable',
      error: errMsg,
    }),
    errMsg
  );
  assert.equal(
    resolveMissingDatabaseNoticeFromHealth({
      ok: false,
      status: 'database_unavailable',
      error: 'Temporary network timeout',
    }),
    null
  );
  // Server explicitly confirms DATABASE_URL is configured (even if DB connection failed)
  assert.equal(
    resolveMissingDatabaseNoticeFromHealth({
      ok: false,
      status: 'database_connection_error',
      code: 'DATABASE_CONNECTION_ERROR',
      databaseConfigured: true,
      error: 'Database connection error: unable to reach Neon PostgreSQL right now.',
    }),
    null
  );
  assert.equal(
    isMissingDatabaseUrlError('DATABASE_URL connection timed out', {
      databaseConfigured: true,
      code: 'DATABASE_CONNECTION_ERROR',
    }),
    false
  );
  assert.equal(
    isMissingDatabaseUrlError('Database unavailable', {
      databaseConfigured: false,
      code: 'DATABASE_URL_MISSING',
    }),
    true
  );
});
