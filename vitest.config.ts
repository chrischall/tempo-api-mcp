import { defineFleetConfig } from '@chrischall/mcp-utils/test/vitest';

// No coverage thresholds (there were none before the preset); v8 text + html reports only.
export default defineFleetConfig({
  test: { coverage: { provider: 'v8', reporter: ['text', 'html'] } },
});
