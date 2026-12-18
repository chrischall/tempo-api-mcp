import { z } from 'zod';
import { asString, briefDate, briefLine, briefWindowParams, buildOptionalBody, CONFIRM_FLOW_SENTENCE, confirmTokenParam, confirmWrite, inBriefWindow, IsoDate, minifiedResult, NO_DATE, UNTRUSTED_DESCRIPTION_SUFFIX } from '@chrischall/mcp-utils';
import { briefKit, briefViewArg, untrustedViewResponse, viewArg, viewResponse } from '../view.js';
import { asObj } from './_input.js';
import { APPROVAL_ALIASES, CHANGE, LOOKUP, workMeta } from './hints.js';
import type { McpServer } from '@modelcontextprotocol/server';
import type { TempoClient } from '../client.js';

// Defence-in-depth against path traversal: Atlassian account ids are
// interpolated into request paths (e.g. /4/timesheet-approvals/user/${id}).
// `.` is allowed (some ids contain it) but `..` is rejected so no path segment
// can climb the URL.
const AccountId = z
  .string()
  .regex(/^[A-Za-z0-9:_.-]+$/, 'Invalid account id')
  .refine((v) => !v.includes('..'), 'Invalid account id');
// Project ids are interpolated into paths too (/4/projects/${id}) — same
// defence-in-depth: no slashes, dots, or query/fragment characters.
const ProjectId = z.string().regex(/^[A-Za-z0-9_-]+$/, 'Invalid project id');

const APPROVAL_BODY = ['comment', 'reviewerAccountId'] as const;

// The five timesheet state transitions Tempo exposes at
// POST /4/timesheet-approvals/user/{accountId}/{action}. They share one request
// shape — period as query params, an optional comment/reviewer body — so they
// are registered from this table rather than hand-rolled five times over.
const TIMESHEET_ACTIONS = [
  {
    action: 'submit',
    tool: 'tempo_submit_timesheet',
    verb: 'Submit',
    detail: "Submit a user's timesheet for the given period for approval, moving it from OPEN to WAITING_FOR_APPROVAL.",
  },
  {
    action: 'approve',
    tool: 'tempo_approve_timesheet',
    verb: 'Approve',
    detail: "Approve a user's submitted timesheet for the given period. Reviewer action — approving locks the period's worklogs against further edits.",
  },
  {
    action: 'reject',
    tool: 'tempo_reject_timesheet',
    verb: 'Reject',
    detail: "Reject a user's submitted timesheet for the given period, sending it back to the user for changes. Reviewer action — supply a comment explaining why.",
  },
  {
    action: 'reopen',
    tool: 'tempo_reopen_timesheet',
    verb: 'Reopen',
    detail: "Reopen a user's already-approved timesheet for the given period, returning it to OPEN so worklogs can be edited again. Reviewer action — this undoes an approval.",
  },
  {
    action: 'recall',
    tool: 'tempo_recall_timesheet',
    verb: 'Recall',
    detail: "Recall a user's own timesheet that was submitted but not yet approved, returning it to OPEN so it can be corrected and resubmitted.",
  },
] as const;

const hours = (s: unknown): string | undefined => (typeof s === 'number' ? `${+(s / 3600).toFixed(2)}h` : undefined);

/**
 * The brief line of one waiting timesheet: who and which period, the period's
 * end as the date it is due by, and the review status with hours logged.
 * The reviewer's free-text `status.comment` is deliberately left out, so the
 * lines carry only Tempo's own fields (ids, dates, an enum, numbers); the
 * other rungs keep the comment. Every rung, brief included, is enveloped.
 */
export function approvalBriefLine(item: unknown): string {
  const a = asObj(item);
  const period = asObj(a.period);
  const from = asString(period.from);
  const to = asString(period.to);
  const who = asString(asObj(a.user).accountId) ?? 'unknown user';
  const title = `Timesheet ${who}${from && to ? `, ${from} to ${to}` : ''}`;
  const key = asString(asObj(a.status).key);
  const label = key ? key.toLowerCase().replace(/_/g, ' ') : 'unknown status';
  const spent = hours(a.timeSpentSeconds);
  const required = hours(a.requiredSeconds);
  const status = spent && required ? `${label}, ${spent} of ${required} logged` : label;
  return briefLine({ title, date: approvalDate(item), status });
}

/** The day a waiting timesheet is due by: its period's end. The brief line prints it and the range filters on it. */
const approvalDate = (item: unknown): string => briefDate(asObj(asObj(item).period).to);

interface DateRange {
  start?: string | undefined;
  end?: string | undefined;
}

/**
 * The waiting timesheets whose period ends inside the range, plus what the
 * range leaves out that a reviewer still has to act on: older periods (an
 * approval does not stop being due when its period passes) and timesheets
 * with no readable period end. `GET /4/timesheet-approvals/waiting` takes no
 * parameters and returns the whole queue, so the filter runs here.
 */
function approvalsInRange(data: unknown, { start, end }: DateRange) {
  const results = asObj(data).results;
  const all: unknown[] = Array.isArray(results) ? results : [];
  const inRange = all.filter((item) => inBriefWindow(approvalDate(item), start, end));
  const ranged = start !== undefined || end !== undefined;
  const undated = ranged ? all.filter((item) => approvalDate(item) === NO_DATE).length : 0;
  const endedBeforeStart = all.filter((item) => {
    const day = approvalDate(item);
    return start !== undefined && day !== NO_DATE && day < start;
  }).length;
  return { all, inRange, undated, endedBeforeStart };
}

function approvalsBrief(data: unknown, range: DateRange) {
  const { inRange, undated, endedBeforeStart } = approvalsInRange(data, range);
  const header: string[] = [];
  if (endedBeforeStart > 0) header.push(`${endedBeforeStart} still waiting from periods ending before ${range.start}, not shown`);
  if (undated > 0) header.push(`${undated} waiting with no period end date, not shown`);
  return briefKit.briefResult(inRange.map(approvalBriefLine), { header, more: asObj(asObj(data).metadata).next !== undefined });
}

/** Tempo's payload with `results` narrowed to the range and a `range` count beside it; untouched when no date was given. */
function approvalsFiltered(data: unknown, range: DateRange): unknown {
  if (range.start === undefined && range.end === undefined) return data;
  const { all, inRange, undated, endedBeforeStart } = approvalsInRange(data, range);
  return {
    ...asObj(data),
    results: inRange,
    range: { start: range.start, end: range.end, shown: inRange.length, returnedByTempo: all.length, endedBeforeStart, undated },
  };
}

export function register(server: McpServer, client: TempoClient): void {
  server.registerTool(
    'tempo_get_projects', {
    description: 'Retrieve a paginated list of all Tempo Financial Manager projects.',
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: LOOKUP,
    inputSchema: z.object({
      view: viewArg(),
      offset: z.number().int().optional().describe('Pagination offset'),
      limit: z.number().int().optional().describe('Max results (default 50)'),
    }),
  }, async ({ offset, limit, view }) => {
    const data = await client.request('GET', '/4/projects', undefined, { offset, limit });
    return viewResponse(view, data);
  });

  server.registerTool(
    'tempo_get_project', {
    description: 'Retrieve a single Tempo Financial Manager project by id.',
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: LOOKUP,
    inputSchema: z.object({
      view: viewArg(),
      id: ProjectId.describe('Project id'),
    }),
  }, async ({ id, view }) => {
    const data = await client.request('GET', `/4/projects/${id}`);
    return viewResponse(view, data);
  });

  server.registerTool(
    'tempo_get_timesheet_approval_status', {
    description: `Retrieve the current timesheet approval status for a user in the given period. ${UNTRUSTED_DESCRIPTION_SUFFIX}`,
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: LOOKUP,
    inputSchema: z.object({
      view: viewArg(),
      accountId: AccountId.describe('Atlassian account id of the user'),
      from: IsoDate.describe('Period start date (YYYY-MM-DD)'),
      to: IsoDate.optional().describe('Period end date (YYYY-MM-DD); defaults to the period containing `from`'),
    }),
  }, async ({ accountId, from, to, view }) => {
    const data = await client.request('GET', `/4/timesheet-approvals/user/${accountId}`, undefined, { from, to });
    return untrustedViewResponse(view, data);
  });

  server.registerTool(
    'tempo_get_timesheet_approvals_waiting', {
    description: `Retrieve all timesheets that are currently waiting for approval — the reviewer's queue: timesheets from the past 12 months where the current user is a reviewer. Optional start/end keep only timesheets whose period ends in that range; older ones still waiting are counted, not listed, so omit start (or both) for everything outstanding. ${UNTRUSTED_DESCRIPTION_SUFFIX}`,
    inputSchema: z.object({
      ...briefWindowParams(),
      view: briefViewArg(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: workMeta('whats-due', { canonical: true, when: { start: 'start', end: 'end' }, aliases: APPROVAL_ALIASES }),
  }, async ({ start, end, view }) => {
    const data = await client.request('GET', '/4/timesheet-approvals/waiting');
    if (briefKit.isBrief(view)) return approvalsBrief(data, { start, end });
    return untrustedViewResponse(view, approvalsFiltered(data, { start, end }));
  });

  server.registerTool(
    'tempo_get_timesheet_approvals_by_team', {
    description: `Retrieve every team member's timesheet approval for the given period — the reviewer's view of who has submitted, who is still open, and who has been approved. ${UNTRUSTED_DESCRIPTION_SUFFIX}`,
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: LOOKUP,
    inputSchema: z.object({
      view: viewArg(),
      teamId: z.number().int().describe('Tempo team id'),
      from: IsoDate.describe('Period start date (YYYY-MM-DD)'),
      to: IsoDate.optional().describe('Period end date (YYYY-MM-DD); defaults to the period containing `from`'),
    }),
  }, async ({ teamId, from, to, view }) => {
    const data = await client.request('GET', `/4/timesheet-approvals/team/${teamId}`, undefined, { from, to });
    return untrustedViewResponse(view, data);
  });

  server.registerTool(
    'tempo_get_timesheet_reviewers', {
    description: "Retrieve the users who can review a given user's timesheet. Use this to source `reviewerAccountId` for tempo_submit_timesheet and the other approval actions.",
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: LOOKUP,
    inputSchema: z.object({
      view: viewArg(),
      accountId: AccountId.describe('Atlassian account id of the timesheet owner'),
    }),
  }, async ({ accountId, view }) => {
    const data = await client.request('GET', `/4/timesheet-approvals/user/${accountId}/reviewers`);
    return viewResponse(view, data);
  });

  server.registerTool(
    'tempo_search_timesheet_approval_logs', {
    description: `Search timesheet approval audit logs. Requires appropriate Tempo permissions; results may contain PII (account ids, reviewer actions). Paginated via nextPageToken from the previous response. ${UNTRUSTED_DESCRIPTION_SUFFIX}`,
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: LOOKUP,
    inputSchema: z.object({
      view: viewArg(),
      userAccountIds: z.array(z.string()).optional().describe('Filter by Atlassian account ids of the timesheet users'),
      updatedFrom: z.string().optional().describe('Logs updated from this date/time (YYYY-MM-DD or YYYY-MM-DDTHH:mm:ssZ, within past 2 years)'),
      nextPageToken: z.string().optional().describe('Page token from the previous response metadata'),
      limit: z.number().int().optional().describe('Max results'),
    }),
  }, async ({ userAccountIds, updatedFrom, nextPageToken, limit, view }) => {
    const qs = buildOptionalBody({ nextPageToken, limit }, ['nextPageToken', 'limit'] as const);
    const body = buildOptionalBody(
      { userAccountIds, updatedFrom },
      ['userAccountIds', 'updatedFrom'] as const
    );
    const data = await client.request('POST', '/4/timesheet-approvals/logs/search', body, qs);
    return untrustedViewResponse(view, data);
  });

  for (const { action, tool, verb, detail } of TIMESHEET_ACTIONS) {
    server.registerTool(tool, {
      description: `${detail} ${CONFIRM_FLOW_SENTENCE}`,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      _meta: CHANGE,
      inputSchema: z.object({
        accountId: AccountId.describe('Atlassian account id of the timesheet owner'),
        from: IsoDate.describe('Period start date (YYYY-MM-DD) — use tempo_get_periods to find valid period boundaries'),
        to: IsoDate.optional().describe('Period end date (YYYY-MM-DD); defaults to the period containing `from`'),
        comment: z.string().optional().describe('Comment recorded against the approval action'),
        reviewerAccountId: z.string().optional().describe('Atlassian account id of the reviewer (see tempo_get_timesheet_approvals_waiting)'),
        confirmToken: confirmTokenParam,
      }),
    }, async ({ accountId, from, to, comment, reviewerAccountId, confirmToken }, ctx) => {
      const path = `/4/timesheet-approvals/user/${accountId}/${action}`;
      const query = { from, to };
      // The spec marks the body optional, but the live API rejects a bodiless
      // POST with 400 "Missing payload" — always send an object, even `{}`.
      const body = buildOptionalBody({ comment, reviewerAccountId }, APPROVAL_BODY);
      const gate = await confirmWrite(ctx, {
        tool,
        action: `timesheet.${action}`,
        summary: `${verb} timesheet for ${accountId} covering ${from}${to ? ` to ${to}` : ''}`,
        account: undefined,
        target: accountId,
        request: { method: 'POST', path, body, query },
        confirmToken,
      });
      if (gate) return gate;
      const data = await client.request('POST', path, body, query);
      return minifiedResult(data);
    });
  }

  server.registerTool(
    'tempo_get_periods', {
    description: 'Retrieve Tempo period definitions (used for timesheet approval cycles).',
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: LOOKUP,
    inputSchema: z.object({
      view: viewArg(),
      from: IsoDate.describe('Start date (YYYY-MM-DD)'),
      to: IsoDate.describe('End date (YYYY-MM-DD)'),
    }),
  }, async ({ from, to, view }) => {
    const data = await client.request('GET', '/4/periods', undefined, { from, to });
    return viewResponse(view, data);
  });

  server.registerTool(
    'tempo_get_user_schedule', {
    description: 'Retrieve the work schedule for a user, including planned working hours per day.',
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: LOOKUP,
    inputSchema: z.object({
      view: viewArg(),
      accountId: AccountId.describe('Atlassian account id of the user'),
      from: IsoDate.describe('Start date (YYYY-MM-DD)'),
      to: IsoDate.describe('End date (YYYY-MM-DD)'),
    }),
  }, async ({ accountId, from, to, view }) => {
    const data = await client.request('GET', `/4/user-schedule/${accountId}`, undefined, { from, to });
    return viewResponse(view, data);
  });

  server.registerTool(
    'tempo_get_global_configuration', {
    description: 'Retrieve the global Tempo configuration settings.',
    inputSchema: z.object({
      view: viewArg(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: LOOKUP,
  }, async ({ view }) => {
    const data = await client.request('GET', '/4/globalconfiguration');
    return viewResponse(view, data);
  });

  server.registerTool(
    'tempo_get_work_attributes', {
    description: 'Retrieve all Tempo work attributes (custom fields on worklogs).',
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: LOOKUP,
    inputSchema: z.object({
      view: viewArg(),
      offset: z.number().int().optional().describe('Pagination offset'),
      limit: z.number().int().optional().describe('Max results'),
    }),
  }, async ({ offset, limit, view }) => {
    const data = await client.request('GET', '/4/work-attributes', undefined, { offset, limit });
    return viewResponse(view, data);
  });

  server.registerTool(
    'tempo_get_roles', {
    description: 'Retrieve all Tempo roles.',
    inputSchema: z.object({
      view: viewArg(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: LOOKUP,
  }, async ({ view }) => {
    const data = await client.request('GET', '/4/roles');
    return viewResponse(view, data);
  });
}
