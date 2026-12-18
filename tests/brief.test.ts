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

async function brief(payload: unknown, range: Record<string, string> = {}): Promise<string[]> {
  const parsed = await call(payload, { view: 'brief', ...range });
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

describe('the date range of the approval queue (period end, both ends inclusive)', () => {
  const ending = (who: string, to: string) => approval({ user: { accountId: who }, period: { from: '2026-10-01', to } });
  const undated = { user: { accountId: 'undated' }, status: { key: 'IN_REVIEW' } };
  const queue = (...results: unknown[]) => ({ metadata: { count: results.length }, results });
  const who = (lines: string[]) => lines.filter((l) => !l.startsWith('-- ')).map((l) => /^Timesheet ([^, ]+)/.exec(l)?.[1]);
  const notes = (lines: string[]) => lines.filter((l) => l.startsWith('-- '));
  const WEEK = { start: '2026-11-02', end: '2026-11-08' };

  it('keeps periods ending on or between the two days and drops the rest', async () => {
    const lines = await brief(
      queue(
        ending('day-before', '2026-11-01'),
        ending('first-day', '2026-11-02'),
        ending('inside', '2026-11-05'),
        ending('last-day', '2026-11-08'),
        ending('day-after', '2026-11-09'),
      ),
      WEEK,
    );
    expect(who(lines)).toEqual(['first-day', 'inside', 'last-day']);
  });

  it('notes the older timesheets still waiting, and the undated ones, instead of dropping them silently', async () => {
    const lines = await brief(
      queue(ending('old-1', '2026-10-25'), ending('old-2', '2026-11-01'), ending('inside', '2026-11-05'), undated),
      WEEK,
    );
    expect(who(lines)).toEqual(['inside']);
    expect(notes(lines)).toEqual([
      '-- 2 still waiting from periods ending before 2026-11-02, not shown',
      '-- 1 waiting with no period end date, not shown',
    ]);
  });

  it('an empty range says "-- none" and still notes what is overdue', async () => {
    expect(await brief(queue(ending('old', '2026-10-25')), WEEK)).toEqual([
      '-- 1 still waiting from periods ending before 2026-11-02, not shown',
      '-- none',
    ]);
  });

  it('each end is optional: end alone includes everything older, start alone everything newer', async () => {
    const q = queue(ending('old', '2026-10-25'), ending('new', '2026-11-30'));
    const upTo = await brief(q, { end: '2026-11-08' });
    expect(who(upTo)).toEqual(['old']);
    expect(notes(upTo)).toEqual([]);
    expect(who(await brief(q, { start: '2026-11-02' }))).toEqual(['new']);
  });

  it('keeps "-- more" when Tempo reports a further page', async () => {
    const lines = await brief({ metadata: { count: 1, next: 'https://api.tempo.io/4/x?offset=1' }, results: [ending('inside', '2026-11-05')] }, WEEK);
    expect(lines.at(-1)).toBe('-- more');
  });

  it('with no dates lists everything, undated included, with no note', async () => {
    const lines = await brief(queue(ending('old', '2026-10-25'), undated));
    expect(who(lines)).toEqual(['old', 'undated']);
    expect(notes(lines)).toEqual([]);
  });

  it.each(['compact', 'full'])('filters the %s rung too, and counts what was left out', async (view) => {
    const payload = queue(ending('old', '2026-10-25'), ending('inside', '2026-11-05'), ending('later', '2026-11-30'), undated);
    const parsed = await call(payload, { view, ...WEEK });
    expect(parsed.untrusted_content).toBe(true);
    expect(parsed.results.map((r: { user: { accountId: string } }) => r.user.accountId)).toEqual(['inside']);
    expect(parsed.range).toEqual({ ...WEEK, shown: 1, returnedByTempo: 4, endedBeforeStart: 1, undated: 1 });
    const all = await call(payload, { view });
    expect(all.results).toEqual(payload.results);
    expect(all.metadata).toEqual(payload.metadata);
    expect(all.range).toBeUndefined();
  });

  it('refuses a date that is not YYYY-MM-DD, and sends no range to Tempo (the endpoint takes none)', async () => {
    const client = { request: vi.fn().mockResolvedValue(queue()) } as unknown as TempoClient;
    const h = await createTestHarness((server) => registerProjects(server, client));
    const bad = await h.callTool(BRIEF, { start: '11/02/2026' });
    expect(bad.isError).toBe(true);
    expect(client.request).not.toHaveBeenCalled();
    await h.callTool(BRIEF, { view: 'brief', ...WEEK });
    expect(client.request).toHaveBeenCalledWith('GET', '/4/timesheet-approvals/waiting');
    await h.close();
  });
});
