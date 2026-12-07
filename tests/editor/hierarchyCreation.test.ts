import { describe, expect, it, vi } from 'vitest';
import { createHierarchyFromMenu } from '../../src/editor/hierarchyCreation';
import { sampleDoc } from './sampleDoc';

describe('O2 hierarchy creation integration', () => {
  it('does not mutate the graph when F2 validation is unavailable', () => {
    const doc = sampleDoc();
    const before = JSON.stringify(doc);
    const result = createHierarchyFromMenu(doc, { kind: 'rooted', stateId: 'idle' }, null);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('COMPLEX_REGION');
    expect(JSON.stringify(doc)).toBe(before);
  });

  it('forwards rooted state IDs and applies no local graph transformation', () => {
    const doc = sampleDoc();
    const next = { ...doc, metadata: { created: true } };
    const create = vi.fn().mockReturnValue({ ok: true, value: { doc: next, regionId: 'new' } });
    const result = createHierarchyFromMenu(doc, { kind: 'rooted', stateId: 'idle' }, { create });
    expect(create).toHaveBeenCalledWith(doc, { kind: 'rooted', stateId: 'idle' });
    expect(result.ok && result.value.doc).toBe(next);
  });

  it.each(['nested', 'enclosing'] as const)('forwards %s region IDs', (kind) => {
    const doc = sampleDoc();
    const create = vi.fn().mockReturnValue({ ok: false, error: { code: 'SIDE_ENTRY', message: 'Invalid entry' } });
    const result = createHierarchyFromMenu(doc, { kind, regionId: 'work' }, { create });
    expect(create).toHaveBeenCalledWith(doc, { kind, regionId: 'work' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toBe('Invalid entry');
  });

  it('converts unexpected model exceptions into diagnostics', () => {
    const doc = sampleDoc();
    const create = vi.fn().mockImplementation(() => { throw new Error('Unexpected failure'); });
    const result = createHierarchyFromMenu(doc, { kind: 'rooted', stateId: 'idle' }, { create });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatchObject({ code: 'STORAGE_ERROR', message: 'Unexpected failure' });
  });
});
