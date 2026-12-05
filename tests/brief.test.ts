import { describe, it, expect, vi } from 'vitest';
import { createTestHarness, textOf } from '@chrischall/mcp-utils/test';
import { register as registerProjects } from '../src/tools/projects.js';
import type { TempoClient } from '../src/client.js';

/**
 * The `view: "brief"` rung of the one canonical read (the reviewer's queue),
 * per mcp-utils' consolidated brief-view contract: one line per item,
 * `title — <YYYY-MM-DD | no date> — <status>`, at most 120 chars, carried as
 * `data: string[]` inside the untrusted envelope, with `-- ` note lines.
 */

const BRIEF = 'tempo_get_timesheet_approvals_waiting';

async function call(payload: unknown, args: Record<string, unknown>) {
  const client = { request: vi.fn().mockResolvedValue(payload) } as unknown as TempoClient;
  const h = await createTestHarness((server) => registerProjects(server, client));
  const result = await h.callTool(BRIEF, args);
  await h.close();
  return JSON.parse(textOf(result));
}

async function brief(payload: unknown): Promise<string[]> {
  const parsed = await call(payload, { view: 'brief' });
  expect(parsed.untrusted_content).toBe(true);
  return parsed.data as string[];
}

const approval = (over: Record<string, unknown> = {}) => ({
  period: { from: '2026-10-26', to: '2026-11-01' },
  requiredSeconds: 144000,
  timeSpentSeconds: 138600,
  user: { accountId: 'acc-1' },
  status: { key: 'IN_REVIEW', comment: 'please approve before Friday', updatedAt: '2026-11-02' },
  ...over,
});

describe('the brief view of the approval queue', () => {
  it('answers one line per timesheet: title — ISO date — status', async () => {
    const lines = await brief({ metadata: { count: 2 }, results: [approval(), approval({ user: { accountId: 'acc-2' }, timeSpentSeconds: 144000 })] });
    expect(lines).toEqual([
      'Timesheet acc-1, 2026-10-26 to 2026-11-01 — 2026-11-01 — in review, 38.5h of 40h logged',
      'Timesheet acc-2, 2026-10-26 to 2026-11-01 — 2026-11-01 — in review, 40h of 40h logged',
    ]);
  });

  it('leaves the reviewer comment out (it stays on the full rungs)', async () => {
    const lines = await brief({ metadata: { count: 1 }, results: [approval()] });
    expect(lines.join('\n')).not.toContain('please approve');
  });

  it('every line is at most 120 chars, even for a long id', async () => {
    const lines = await brief({ metadata: { count: 1 }, results: [approval({ user: { accountId: 'x'.repeat(200) } })] });
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(120);
    expect(lines[0]).toMatch(/— 2026-11-01 — in review, 38\.5h of 40h logged$/);
  });

  it('flattens control characters so one item is one line', async () => {
    const lines = await brief({ metadata: { count: 1 }, results: [approval({ user: { accountId: 'a\nb' } })] });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('\n');
  });

  it('says "no date" and "unknown status" when Tempo omits them', async () => {
    const lines = await brief({ metadata: { count: 1 }, results: [{ user: { accountId: 'acc-3' } }] });
    expect(lines).toEqual(['Timesheet acc-3 — no date — unknown status']);
  });

  it('answers "-- none" for an empty queue', async () => {
    expect(await brief({ metadata: { count: 0 }, results: [] })).toEqual(['-- none']);
    expect(await brief({})).toEqual(['-- none']);
  });

  it('adds a "-- more" note when Tempo reports a further page', async () => {
    const lines = await brief({ metadata: { count: 1, next: 'https://api.tempo.io/4/x?offset=1' }, results: [approval()] });
    expect(lines.at(-1)).toBe('-- more');
  });

  it('the default rung is unchanged (compact, inside the untrusted envelope)', async () => {
    const parsed = await call({ metadata: { count: 1 }, results: [approval()] }, {});
    expect(parsed.untrusted_content).toBe(true);
    expect(parsed.results[0].status.comment).toBe('please approve before Friday');
  });
});
