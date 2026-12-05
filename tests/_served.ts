import { vi } from 'vitest';
import { listRegisteredTools, type ListedTool } from '@chrischall/mcp-utils/test';
import { register as registerWorklogs } from '../src/tools/worklogs.js';
import { register as registerPlans } from '../src/tools/plans.js';
import { register as registerTeams } from '../src/tools/teams.js';
import { register as registerAccounts } from '../src/tools/accounts.js';
import { register as registerProjects } from '../src/tools/projects.js';
import { register as registerHealthcheck } from '../src/tools/health.js';
import type { TempoClient } from '../src/client.js';

/**
 * The full served `tools/list` (annotations, inputSchema and `_meta`
 * included), read off the registrars in-process. Timesheet actions register in
 * a loop, so a hand-kept list or a source scan would miss them.
 */
export function servedTools(): Promise<ListedTool[]> {
  const client = { request: vi.fn() } as unknown as TempoClient;
  return listRegisteredTools([
    ...[registerWorklogs, registerPlans, registerTeams, registerAccounts, registerProjects].map(
      (register) => (server: Parameters<typeof register>[0]) => register(server, client),
    ),
    (server) => registerHealthcheck(server, client, () => undefined),
  ]);
}
