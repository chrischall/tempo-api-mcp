import { beforeAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { checkManifestRoster, checkPackaging, checkReleaseFiles, type ListedTool } from '@chrischall/mcp-utils/test';
import { servedTools } from './_served.js';

const root = join(import.meta.dirname, '..');

let tools: ListedTool[];
beforeAll(async () => {
  tools = await servedTools();
});

describe('packaging', () => {
  it('package.json, plugin, .mcp.json, server.json and manifest.json meet the publish invariants', () => {
    expect(checkPackaging({ root })).toEqual([]);
  });

  it('manifest.json lists exactly the served tools', () => {
    expect(checkManifestRoster({ root, registered: tools })).toEqual([]);
  });

  it('every version-bearing file matches package.json and is a release-please extra-file', () => {
    expect(checkReleaseFiles({ root, versionFiles: ['src/index.ts'] })).toEqual([]);
  });
});
