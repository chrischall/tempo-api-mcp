import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineServerBootSuite } from '@chrischall/mcp-utils/test';

const root = join(import.meta.dirname, '..');

// The npm bin boots with node_modules, and dist/bundle.js boots alone, both with
// no TEMPO_API_TOKEN: the token error is deferred to the first tool call.
defineServerBootSuite({
  root,
  minTools: 40,
  mustInclude: ['tempo_healthcheck', 'tempo_get_timesheet_approvals_waiting'],
  blankEnv: ['TEMPO_API_TOKEN'],
});

describe('project-scoped .mcp.json', () => {
  it('does not reference CLAUDE_PLUGIN_ROOT', () => {
    // The repo-root .mcp.json is only read for a project-scoped launch (Claude
    // Code opened in this repo), where Claude Code does NOT define
    // CLAUDE_PLUGIN_ROOT — `${CLAUDE_PLUGIN_ROOT}/dist/...` collapses to
    // `/dist/...` and the server dies at startup (regressed in #205).
    expect(readFileSync(join(root, '.mcp.json'), 'utf8')).not.toContain('CLAUDE_PLUGIN_ROOT');
  });
});
