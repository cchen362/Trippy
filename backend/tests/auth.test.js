import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import express from 'express';
import cookieParser from 'cookie-parser';
import { initDb, getDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrations.js';
import * as authService from '../src/services/auth.js';
import authRoutes from '../src/routes/auth.js';
import { AUTH_RATE_LIMIT } from '../src/middleware/rateLimit.js';

let tmpDir;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'trippy-auth-test-'));
  initDb(join(tmpDir, 'test.db'));
  await runMigrations();
});

afterAll(() => {
  getDb().close();
  rmSync(tmpDir, { recursive: true });
});

describe('authService.needsSetup', () => {
  it('returns true when no users exist', () => {
    expect(authService.needsSetup()).toBe(true);
  });
});

describe('authService.setup', () => {
  it('creates admin user and invite code, returns session token', () => {
    const result = authService.setup('admin', 'password123', 'Admin');
    expect(result.token).toBeTruthy();
    expect(result.user.username).toBe('admin');
    expect(result.user.is_admin).toBe(1);
    expect(authService.needsSetup()).toBe(false);

    const db = getDb();
    const code = db.prepare("SELECT value FROM settings WHERE key='invite_code'").get();
    expect(code.value).toHaveLength(8);
  });
});

describe('authService.register', () => {
  it('registers a new user with valid invite code', () => {
    const db = getDb();
    const { value: code } = db.prepare("SELECT value FROM settings WHERE key='invite_code'").get();
    const result = authService.register('traveller', 'pass456', 'Traveller', code);
    expect(result.token).toBeTruthy();
    expect(result.user.is_admin).toBe(0);
  });

  it('throws with invalid invite code', () => {
    expect(() =>
      authService.register('other', 'pass', 'Other', 'WRONGCODE')
    ).toThrow('Invalid invite code');
  });

  it('throws with duplicate username', () => {
    const db = getDb();
    const { value: code } = db.prepare("SELECT value FROM settings WHERE key='invite_code'").get();
    expect(() =>
      authService.register('traveller', 'pass', 'Dup', code)
    ).toThrow('Username already taken');
  });
});

describe('authService.login', () => {
  it('returns session token for valid credentials', () => {
    const result = authService.login('admin', 'password123');
    expect(result.token).toBeTruthy();
  });

  it('throws for wrong password', () => {
    expect(() => authService.login('admin', 'wrongpass')).toThrow('Invalid credentials');
  });

  it('throws for unknown username', () => {
    expect(() => authService.login('nobody', 'pass')).toThrow('Invalid credentials');
  });
});

describe('authService.validateToken', () => {
  it('returns user for valid token', () => {
    const { token } = authService.login('admin', 'password123');
    const user = authService.validateToken(token);
    expect(user.username).toBe('admin');
  });

  it('returns null for invalid token', () => {
    expect(authService.validateToken('bad-token')).toBeNull();
  });
});

describe('rate limiting on /api/auth', () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    const app = express();
    // As in index.js: the client address is the one the proxy in front reports,
    // which also gives each test below its own counter.
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/auth', authRoutes);
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  function call(ip, path, { body, token } = {}) {
    const headers = { 'X-Forwarded-For': ip };
    if (body) headers['Content-Type'] = 'application/json';
    if (token) headers.Cookie = `auth_token=${token}`;
    return fetch(`${baseUrl}/api/auth${path}`, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  const goodLogin = { username: 'admin', password: 'password123' };
  const badLogin = { username: 'admin', password: 'wrongpass' };

  async function spendAllowance(ip) {
    for (let i = 0; i < AUTH_RATE_LIMIT; i++) {
      expect((await call(ip, '/login', { body: badLogin })).status).toBe(401);
    }
  }

  it('does not count app loads against sign-in (F-41-51)', async () => {
    const ip = '203.0.113.1';
    const { token } = authService.login('admin', 'password123');

    for (let i = 0; i < AUTH_RATE_LIMIT * 3; i++) {
      expect((await call(ip, '/status')).status).toBe(200);
      expect((await call(ip, '/me', { token })).status).toBe(200);
      expect((await call(ip, '/me')).status).toBe(401);
    }

    const res = await call(ip, '/login', { body: goodLogin });
    expect(res.status).toBe(200);
    expect(res.headers.get('ratelimit-remaining')).toBe(String(AUTH_RATE_LIMIT - 1));
  });

  it('refuses password attempts past the cap, the right password included', async () => {
    const ip = '203.0.113.2';
    await spendAllowance(ip);

    expect((await call(ip, '/login', { body: badLogin })).status).toBe(429);
    expect((await call(ip, '/login', { body: goodLogin })).status).toBe(429);
    // The app itself still loads for someone whose sign-in is paused.
    expect((await call(ip, '/status')).status).toBe(200);
  });

  it('shares the one counter across login, register and setup', async () => {
    const ip = '203.0.113.3';
    await spendAllowance(ip);

    const register = { username: 'x', password: 'y', displayName: 'X', inviteCode: 'WRONGCODE' };
    expect((await call(ip, '/register', { body: register })).status).toBe(429);
    expect((await call(ip, '/setup', { body: goodLogin })).status).toBe(429);
    // Express matches these spellings to the same route, so the limit must follow.
    expect((await call(ip, '/LOGIN/', { body: goodLogin })).status).toBe(429);
  });

  it('counts each client address on its own', async () => {
    await spendAllowance('203.0.113.4');

    expect((await call('203.0.113.4', '/login', { body: goodLogin })).status).toBe(429);
    expect((await call('203.0.113.5', '/login', { body: goodLogin })).status).toBe(200);
  });
});
