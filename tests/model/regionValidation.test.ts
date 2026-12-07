import { describe, expect, it } from 'vitest';
import { createMembershipSessionApi } from '../../src/editor/membershipSession';
import { createHierarchyModel, regionValidation } from '../../src/model';
import type { StateMachineDocument } from '../../src/types/graph';
import { alternatives, linear, nested, parallelJoin, sideEntry } from '../fixtures/hierarchy';

const top = { parentId: null };
const { validate, maximalRegion, exportForPa } = regionValidation;

function connect(doc: StateMachineDocument, source: string, target: string, id = `${source}-${target}`) {
  doc.edges.push({ id, source, target, waypoints: [] });
}

describe('region validation', () => {
  it('allows multiple external transitions to one entry and detects a side entry', () => {
    const doc = sideEntry();
    connect(doc, 'X', 'S2', 'second-X-S2');
    expect(validate(doc, top, { entryStateId: null, memberStateIds: ['S2', 'S3'] })).toEqual({
      entryCandidates: ['S2'],
      result: { ok: true, value: { entryStateId: 'S2', memberStateIds: ['S2', 'S3'] } },
    });
    expect(validate(doc, top, { entryStateId: 'S1', memberStateIds: ['S1', 'S2'] })).toMatchObject({
      entryCandidates: [],
      result: { ok: false, error: { code: 'SIDE_ENTRY', stateIds: ['S2'], transitionIds: ['X-S2', 'second-X-S2'] } },
    });
    expect(validate(doc, top, { entryStateId: 'S3', memberStateIds: ['S2', 'S3'] })).toMatchObject({
      entryCandidates: ['S2'], result: { ok: false, error: { code: 'SIDE_ENTRY' } },
    });
  });

  it('allows alternatives with multiple exits and reports disconnected or unreachable proposals', () => {
    expect(validate(alternatives(), top, { entryStateId: 'R', memberStateIds: ['R', 'A', 'B'] }).result.ok).toBe(true);
    expect(validate(alternatives(), top, { entryStateId: null, memberStateIds: ['A', 'B'] }).result)
      .toMatchObject({ ok: false, error: { code: 'DISCONNECTED' } });
    expect(validate(linear(), top, { entryStateId: 'S3', memberStateIds: ['S1', 'S2', 'S3'] }))
      .toMatchObject({
        entryCandidates: ['S1'],
        result: { ok: false, error: { code: 'DISCONNECTED', stateIds: ['S1', 'S2'] } },
      });
    expect(validate(parallelJoin(), top, { entryStateId: null, memberStateIds: ['A', 'B', 'Join'] }).result)
      .toMatchObject({ ok: false, error: { code: 'SIDE_ENTRY', transitionIds: ['Fork-A', 'Fork-B'] } });
  });

  it('reports all legal cycle entries and requires a choice when inference is ambiguous', () => {
    const doc = linear();
    connect(doc, 'S2', 'S1');
    const memberStateIds = doc.nodes.map(({ id }) => id);
    expect(validate(doc, top, { entryStateId: null, memberStateIds })).toMatchObject({
      entryCandidates: ['S1', 'S2'], result: { ok: false, error: { code: 'COMPLEX_REGION' } },
    });
    expect(validate(doc, top, { entryStateId: 'S2', memberStateIds }).result.ok).toBe(true);
  });

  it('rejects parent crossing, partial overlap, and invalid membership', () => {
    const doc = nested();
    expect(validate(doc, { parentId: 'inner' }, { entryStateId: 'S2', memberStateIds: ['S2', 'S4'] }).result)
      .toMatchObject({ ok: false, error: { code: 'PARENT_BOUNDARY', stateIds: ['S4'] } });
    expect(validate(doc, top, { entryStateId: 'S1', memberStateIds: ['S1', 'S2'] }).result)
      .toMatchObject({ ok: false, error: { code: 'PARTIAL_OVERLAP', regionIds: ['outer'] } });
    expect(validate(doc, { parentId: 'outer', regionId: 'inner' }, { entryStateId: 'S2', memberStateIds: ['S2'] }).result.ok)
      .toBe(true);
    expect(validate(doc, top, { entryStateId: null, memberStateIds: ['S4', 'S4'] }).result)
      .toMatchObject({ ok: false, error: { code: 'INVALID_MEMBERSHIP' } });
    expect(validate(doc, { ...top, regionId: 'inner' }, { entryStateId: 'S2', memberStateIds: ['S2', 'S3'] }).result)
      .toMatchObject({ ok: false, error: { code: 'PARENT_BOUNDARY' } });
  });
});

describe('maximal region', () => {
  it('takes the full linear suffix or stops before a side entry and its unreachable tail', () => {
    expect(maximalRegion(linear(), { ...top, entryStateId: 'S2' })).toMatchObject({
      ok: true, value: { memberStateIds: ['S2', 'S3', 'S4', 'S5'] },
    });
    expect(maximalRegion(sideEntry(), { ...top, entryStateId: 'S1' })).toMatchObject({
      ok: true, value: { memberStateIds: ['S1'] },
      diagnostics: [{ code: 'COMPLEX_REGION', stateIds: ['S2', 'S3'], transitionIds: ['X-S2'] }],
    });
  });

  it('includes a parallel join only when its incoming branches can all participate', () => {
    expect(maximalRegion(parallelJoin(), { ...top, entryStateId: 'A' })).toMatchObject({
      ok: true, value: { memberStateIds: ['A'] }, diagnostics: [{ transitionIds: ['B-Join'] }],
    });
    expect(maximalRegion(parallelJoin(), { ...top, entryStateId: 'Fork' })).toMatchObject({
      ok: true, value: { memberStateIds: ['Fork', 'A', 'B', 'Join', 'End'] },
    });
  });

  it('preserves the parent boundary and requires complete enclosures', () => {
    const doc = nested();
    expect(maximalRegion(doc, { parentId: 'inner', entryStateId: 'S2' })).toMatchObject({
      ok: true, value: { memberStateIds: ['S2', 'S3'] },
    });
    expect(maximalRegion(doc, { parentId: 'outer', entryStateId: 'S2', includeRegionId: 'inner' }))
      .toMatchObject({ ok: true, value: { memberStateIds: ['S2', 'S3'] } });
    expect(maximalRegion(doc, { ...top, entryStateId: 'S2', includeRegionId: 'outer' })).toMatchObject({
      ok: false, error: { code: 'COMPLEX_REGION', regionIds: ['outer'] },
    });
  });

  it('rechecks incoming edges after pruning and keeps independently reachable branches', () => {
    const doc = parallelJoin();
    doc.nodes.push({ ...doc.nodes[0], id: 'Outside' }, { ...doc.nodes[0], id: 'Safe' });
    connect(doc, 'Outside', 'B');
    connect(doc, 'Fork', 'Safe');
    connect(doc, 'Join', 'Fork');
    expect(maximalRegion(doc, { ...top, entryStateId: 'Fork' })).toMatchObject({
      ok: true, value: { memberStateIds: ['Fork', 'A', 'Safe'] },
      diagnostics: [{ code: 'COMPLEX_REGION', transitionIds: ['Outside-B', 'B-Join'] }],
    });
  });

  it('prunes an entire child if one member must be excluded', () => {
    const doc = nested();
    connect(doc, 'S4', 'S3');
    expect(maximalRegion(doc, { parentId: 'outer', entryStateId: 'S1' })).toMatchObject({
      ok: true, value: { memberStateIds: ['S1'] },
      diagnostics: [{ regionIds: ['inner'], transitionIds: ['S4-S3'] }],
    });
    expect(maximalRegion(doc, { parentId: 'outer', entryStateId: 'S2', includeRegionId: 'inner' }))
      .toMatchObject({ ok: false, error: { code: 'COMPLEX_REGION', regionIds: ['inner'] } });
  });

  it('returns a structural diagnostic for a cyclic region hierarchy', () => {
    const doc = nested();
    doc.regions[0].parentId = 'inner';
    expect(maximalRegion(doc, { ...top, entryStateId: 'S1' })).toMatchObject({
      ok: false, error: { code: 'COMPLEX_REGION', regionIds: ['outer', 'inner'] },
    });
  });
});

describe('PA export and F1/F3 integration', () => {
  it('exports semantic boundaries, nested region IDs, and stored PA status', () => {
    const doc = nested(true);
    doc.regions[1].collapsed = true;
    connect(doc, 'S4', 'S1');
    connect(doc, 'S2', 'S4');
    const before = JSON.stringify(doc);
    expect(exportForPa(doc)).toEqual({
      ok: true, value: { status: 'pending', regions: [
        { id: 'outer', parentId: null, childRegionIds: ['inner'], entryStateId: 'S1',
          memberStateIds: ['S1', 'S2', 'S3'], incomingTransitionIds: ['S4-S1'],
          outgoingTransitionIds: ['S3-S4', 'S2-S4'] },
        { id: 'inner', parentId: 'outer', childRegionIds: [], entryStateId: 'S1',
          memberStateIds: ['S1', 'S2', 'S3'], incomingTransitionIds: ['S4-S1'],
          outgoingTransitionIds: ['S3-S4', 'S2-S4'] },
      ] },
    });
    expect(JSON.stringify(doc)).toBe(before);
  });

  it('exports only explicit entries and rejects an illegal stored entry', () => {
    const doc = nested();
    doc.metadata = undefined;
    expect(exportForPa(doc)).toEqual({ ok: true, value: { status: null, regions: [] } });
    doc.metadata = { task2Hierarchy: { entryByRegionId: { inner: 'S2' }, paStatus: 'synchronized' } };
    expect(exportForPa(doc)).toMatchObject({
      ok: true, value: { status: 'synchronized', regions: [{ id: 'inner', parentId: 'outer' }] },
    });
    connect(doc, 'S4', 'S3');
    expect(exportForPa(doc)).toMatchObject({
      ok: false, error: { code: 'SIDE_ENTRY', regionIds: ['inner'], transitionIds: ['S4-S3'] },
    });
  });

  it('supports rooted creation and commits an F3 proposal with a new legal entry', () => {
    const model = createHierarchyModel(regionValidation);
    const sessions = createMembershipSessionApi(model, regionValidation);
    const created = model.create(linear(), { kind: 'rooted', stateId: 'S1' });
    if (!created.ok) throw new Error(created.error.message);
    const { doc, regionId } = created.value;
    const started = sessions.begin(doc, regionId);
    if (!started.ok) throw new Error(started.error.message);
    const toggled = sessions.toggle(doc, started.value, 'S1');
    if (!toggled.ok) throw new Error(toggled.error.message);
    const accepted = sessions.accept(doc, toggled.value);
    if (!accepted.ok) throw new Error(accepted.error.message);
    expect(exportForPa(accepted.value.doc)).toMatchObject({
      ok: true, value: { status: 'pending', regions: [{
        id: regionId, entryStateId: 'S2', memberStateIds: ['S2', 'S3', 'S4', 'S5'],
        incomingTransitionIds: ['S1-S2'],
      }] },
    });
    expect(model.get(doc, regionId)).toMatchObject({ ok: true, value: { entryStateId: 'S1' } });
  });

  it('lets F3 keep a disconnected root-removal proposal and rejects its acceptance', () => {
    const model = createHierarchyModel(regionValidation);
    const sessions = createMembershipSessionApi(model, regionValidation);
    const doc = alternatives();
    const created = model.create(doc, { kind: 'rooted', stateId: 'R' });
    if (!created.ok) throw new Error(created.error.message);
    const narrowed = model.update(created.value.doc, created.value.regionId, {
      entryStateId: 'R', memberStateIds: ['R', 'A', 'B'],
    });
    if (!narrowed.ok) throw new Error(narrowed.error.message);
    const snapshot = narrowed.value.doc;
    const started = sessions.begin(snapshot, created.value.regionId);
    if (!started.ok) throw new Error(started.error.message);
    const toggled = sessions.toggle(snapshot, started.value, 'R');
    if (!toggled.ok) throw new Error(toggled.error.message);
    expect(toggled.value.diagnostics).toMatchObject([{ code: 'DISCONNECTED' }]);
    expect(sessions.accept(snapshot, toggled.value)).toMatchObject({
      ok: false, error: { code: 'DISCONNECTED' },
    });
  });
});
