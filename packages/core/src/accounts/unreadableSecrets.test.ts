import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { accounts } from '../db/schema';
import { createAccountServices } from '../domains/account';
import { createHarness, type Harness } from '../domains/account/testing';
import { SessionInvalidError } from '../errors/errors';
import { SchoolPortalSessionStore } from './sessionStores';

/** Replaces an account's secrets with ciphertext the current key cannot open. */
async function corrupt(harness: Harness, accountId: number): Promise<void> {
  const unreadable = `v1:${'A'.repeat(64)}`;

  await harness.db
    .update(accounts)
    .set({
      password: unreadable,
      hunguSession: unreadable,
      schoolPortalSession: unreadable,
    })
    .where(eq(accounts.id, accountId));
}

describe('secrets that can no longer be decrypted', () => {
  it('read as missing', async () => {
    const harness = await createHarness();
    const id = await harness.seedAccount('s1111111', 'a', true);
    await corrupt(harness, id);

    expect(await harness.credentials.get(id)).toBeNull();
    expect(await harness.hunguSessions.get(id)).toBeNull();
    const schoolPortalSessions = new SchoolPortalSessionStore(harness);
    expect(await schoolPortalSessions.get(id)).toBeNull();
  });

  it('expire the active account like a rejected password', async () => {
    const harness = await createHarness();
    const id = await harness.seedAccount('s1111111', 'a', true);
    await harness.seedAccount('s2222222', 'b');
    // Seeding upserts, which also activates, so pick the account again.
    await harness.activeProfile.set(id);
    await corrupt(harness, id);

    const error = await harness.guard.ensureSession().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SessionInvalidError);
    expect((error as SessionInvalidError).failedAccountId).toBe(id);
    expect((await harness.credentials.all()).map((a) => a.username)).toEqual([
      's2222222',
    ]);
    expect(await harness.activeProfile.get()).toBe(id);
    expect(harness.requests).toHaveLength(0);
  });

  it('do not break the account list', async () => {
    const harness = await createHarness();
    await harness.seedAccount('s1111111', 'a', true);
    const broken = await harness.seedAccount('s2222222', 'b');
    await corrupt(harness, broken);

    const list = await createAccountServices({
      db: harness.db,
      credentials: harness.credentials,
      activeProfile: harness.activeProfile,
      hunguSessions: harness.hunguSessions,
      authenticator: harness.authenticator,
      forgetDiagnosticLog: async () => {},
    }).list();

    expect(list.map((account) => account.username)).toEqual([
      's1111111',
      's2222222',
    ]);
  });
});
