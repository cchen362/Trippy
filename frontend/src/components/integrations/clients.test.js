import { describe, expect, it } from 'vitest';
import { CLIENTS } from './clients.js';

const address = 'https://trippy.example/mcp';
const token = 'trp_demo0000';

describe('CLIENTS', () => {
  it('lists each client once, in order', () => {
    expect(CLIENTS.map((client) => client.id)).toEqual(['claude-code', 'codex', 'other']);
  });

  it.each(CLIENTS)('$id has steps that carry the address and token verbatim', (client) => {
    const steps = client.steps({ address, token });
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      expect(step.text).toBeTruthy();
      if (step.code) expect(step.copyLabel).toMatch(/^Copy /);
    }
    const code = steps.map((step) => step.code ?? '').join('\n');
    expect(code).toContain(address);
    expect(code).toContain(`Bearer ${token}`);
  });
});
