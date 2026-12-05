import { beforeAll, describe, it, expect } from 'vitest';
import { annotationProblems, type ListedTool } from '@chrischall/mcp-utils/test';
import { servedTools } from './_served.js';

/**
 * Every tool declares what it is, read off the REGISTERED config rather than
 * a hand-kept list (timesheet actions register in a loop, which no
 * `registerTool('<literal>'` scan sees).
 *
 * `destructiveHint` defaults to TRUE whenever readOnlyHint is false, so a
 * write that forgets it publishes as destructive and nothing fails — a
 * considered `false` and a forgotten one look identical. The invariant worth
 * pinning is that each write CHOOSES, by the inverse test: a write is
 * additive only when a later call in this same tool set restores the prior
 * state, and anything that reaches another person has no inverse.
 */

let tools: ListedTool[];
beforeAll(async () => {
  tools = await servedTools();
});

// Each has a later call here that undoes it: create ↔ delete, and an update
// is undone by another update carrying the prior values (the merged update
// previews the current record before anything is confirmed). Known limit:
// the merged update only SETS fields — an omitted field carries forward and
// none can be cleared — so an update that fills a previously-empty field
// (a team's lead, an account's budget, a plan's description) cannot be taken
// back to empty. Accepted, as fleet-wide for merged updates: the record
// itself is never lost and every prior value that existed can be restored.
const ADDITIVE = [
  'tempo_create_plan',
  'tempo_update_plan',
  'tempo_create_team',
  'tempo_update_team',
  'tempo_create_account',
  'tempo_update_account',
];

// Deletions have no inverse (a re-create mints a new id), and every timesheet
// approval action moves the timesheet between the owner and their reviewer —
// it reaches another person, so it cannot be taken back. Worklog create and
// update accept remainingEstimateSeconds, which overwrites the Jira ISSUE's
// remaining estimate (not part of the worklog); no tool here reads that
// estimate, so neither deleting the worklog nor re-updating it restores it.
const DESTRUCTIVE = [
  'tempo_create_worklog',
  'tempo_update_worklog',
  'tempo_delete_worklog',
  'tempo_delete_plan',
  'tempo_delete_team',
  'tempo_delete_account',
  'tempo_submit_timesheet',
  'tempo_approve_timesheet',
  'tempo_reject_timesheet',
  'tempo_reopen_timesheet',
  'tempo_recall_timesheet',
];

describe('tool annotations', () => {
  it('registers the full surface (guards against a registrar being dropped here)', () => {
    expect(tools.length).toBeGreaterThanOrEqual(48);
  });

  it('meets the fleet annotation rules (explicit read-only/open-world, writes choose destructive, no destructive reads)', () => {
    expect(annotationProblems(tools)).toEqual([]);
  });

  it('marks every tool open-world (each one calls api.tempo.io)', () => {
    expect(tools.filter((t) => t.annotations?.openWorldHint !== true).map((t) => t.name)).toEqual([]);
  });

  it('classifies each write by the inverse test', () => {
    const writes = tools.filter((t) => t.annotations?.readOnlyHint === false);
    const additive = writes.filter((t) => t.annotations?.destructiveHint === false).map((t) => t.name);
    const destructive = writes.filter((t) => t.annotations?.destructiveHint === true).map((t) => t.name);
    expect(additive.sort()).toEqual([...ADDITIVE].sort());
    expect(destructive.sort()).toEqual([...DESTRUCTIVE].sort());
  });
});
