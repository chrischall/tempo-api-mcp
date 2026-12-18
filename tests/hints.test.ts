import { beforeAll, describe, it, expect } from 'vitest';
import { expectCanonicalReadContract, expectMintHintContract, mintHintReport, type ListedTool } from '@chrischall/mcp-utils/test';
import { servedTools } from './_served.js';

/**
 * `_meta.mint` hints (the mcp-host context-groups contract). The kit checks the
 * rules; the intent table below is this server's decision: every tool is in
 * `work`, ONE read is canonical (the reviewer's queue, whats-due), every write
 * is a change, and every other read is a lookup.
 */

const CANONICAL = 'tempo_get_timesheet_approvals_waiting';

let tools: ListedTool[];
beforeAll(async () => {
  tools = await servedTools();
});

const viewEnum = (t: ListedTool | undefined) =>
  ((t?.inputSchema?.properties ?? {}).view as { enum?: string[] } | undefined)?.enum;

describe('_meta.mint hints', () => {
  it('meets the host contract: work domain, valid keys, aliases, canonical rules', () => {
    expect(tools.length).toBeGreaterThan(40);
    expectMintHintContract(tools, { prefix: 'tempo', domain: 'work' });
  });

  it('intent table: one canonical whats-due read, writes are changes, every other read a lookup', () => {
    const report = mintHintReport(tools, { prefix: 'tempo', domain: 'work' });
    const reads = tools.filter((t) => t.annotations?.readOnlyHint === true && t.name !== 'tempo_healthcheck');
    const writes = tools.filter((t) => t.annotations?.readOnlyHint !== true);
    expect(report.canonical).toEqual([CANONICAL]);
    expect(report.byIntent['whats-due']).toEqual([CANONICAL]);
    expect([...(report.byIntent.change ?? [])].sort()).toEqual(writes.map((t) => t.name).sort());
    expect([...(report.byIntent.lookup ?? [])].sort()).toEqual(
      reads.map((t) => t.name).filter((n) => n !== CANONICAL).sort(),
    );
    expect(Object.keys(report.byIntent).sort()).toEqual(['change', 'lookup', 'whats-due']);
  });

  it('records a decision for every canonical read: the queue is ranged on the period end', () => {
    expectCanonicalReadContract(tools, { [CANONICAL]: 'ranged' });
    const m = tools.find((t) => t.name === CANONICAL)?._meta?.mint as Record<string, unknown> | undefined;
    expect(m?.when).toEqual({ start: 'start', end: 'end' });
    expect(m?.subject).toBeUndefined();
  });

  it('brief is offered only on the canonical read — the other reads keep compact/full', () => {
    expect(viewEnum(tools.find((t) => t.name === CANONICAL))).toEqual(['compact', 'full', 'brief']);
    for (const t of tools) {
      if (t.name === CANONICAL) continue;
      expect(viewEnum(t) ?? [], t.name).not.toContain('brief');
    }
    expect(viewEnum(tools.find((t) => t.name === 'tempo_get_worklogs'))).toEqual(['compact', 'full']);
  });
});
