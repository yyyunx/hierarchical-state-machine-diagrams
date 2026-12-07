import type { StateMachineDocument, TransitionEdge } from '../types/graph';
import type {
  HierarchyDiagnostic, HierarchyRegion, HierarchyResult, MembershipProposal,
  RegionId, RegionScope, RegionValidation, RegionValidationApi, StateId,
} from '../types/hierarchy';
import { indexRegionMembers, readHierarchyMetadata } from './hierarchyMetadata';

type Adjacency = ReadonlyMap<StateId, readonly TransitionEdge[]>;

function fail(
  code: HierarchyDiagnostic['code'],
  message: string,
  ids: Omit<HierarchyDiagnostic, 'code' | 'message'> = {},
): HierarchyResult<never> & { ok: false } {
  return { ok: false, error: { code, message, ...ids } };
}

function indexGraph(doc: StateMachineDocument) {
  const regions = new Map(doc.regions.map((region) => [region.id, region]));
  const outgoing = new Map(doc.nodes.map(({ id }) => [id, [] as TransitionEdge[]]));
  const incoming = new Map(doc.nodes.map(({ id }) => [id, [] as TransitionEdge[]]));
  if (regions.size !== doc.regions.length || outgoing.size !== doc.nodes.length ||
      doc.nodes.some(({ id }) => regions.has(id))) {
    return fail('COMPLEX_REGION', 'State and region IDs must be distinct.');
  }

  const checked = new Set<RegionId>();
  for (const region of doc.regions) {
    const path = new Set<RegionId>();
    let id: RegionId | null = region.id;
    while (id !== null && !checked.has(id)) {
      const ancestor = regions.get(id);
      if (!ancestor) return fail('UNKNOWN_ID', 'Unknown parent region.', { regionIds: [id] });
      if (path.has(id)) return fail('COMPLEX_REGION', 'The region hierarchy contains a cycle.', {
        regionIds: [...path],
      });
      path.add(id);
      id = ancestor.parentId;
    }
    for (const visited of path) checked.add(visited);
  }

  for (const { id, regionId } of doc.nodes) {
    if (regionId !== null && !regions.has(regionId)) {
      return fail('UNKNOWN_ID', 'A state belongs to an unknown region.', {
        stateIds: [id], regionIds: [regionId],
      });
    }
  }
  const transitionIds = new Set<string>();
  for (const edge of doc.edges) {
    const sources = outgoing.get(edge.source);
    const targets = incoming.get(edge.target);
    if (!sources || !targets) {
      return fail('UNKNOWN_ID', 'A transition has an unknown endpoint.', {
        stateIds: [edge.source, edge.target].filter((id) => !outgoing.has(id)),
        transitionIds: [edge.id],
      });
    }
    if (transitionIds.has(edge.id)) {
      return fail('COMPLEX_REGION', 'Transition IDs must be distinct.', { transitionIds: [edge.id] });
    }
    transitionIds.add(edge.id);
    sources.push(edge);
    targets.push(edge);
  }

  return { ok: true as const, value: { regions, incoming, outgoing, members: indexRegionMembers(doc) } };
}

type GraphIndex = Extract<ReturnType<typeof indexGraph>, { ok: true }>['value'];

function indexScope(graph: GraphIndex, { parentId, regionId }: RegionScope) {
  const allowed = parentId === null ? new Set(graph.outgoing.keys()) : graph.members.get(parentId);
  if (!allowed) {
    return fail('UNKNOWN_ID', 'Unknown scope parent.', { regionIds: parentId === null ? [] : [parentId] });
  }
  if (regionId !== undefined) {
    const region = graph.regions.get(regionId);
    if (!region) return fail('UNKNOWN_ID', 'Unknown region to replace.', { regionIds: [regionId] });
    if (region.parentId !== parentId) {
      return fail('PARENT_BOUNDARY', 'The replacement must stay under its current parent.', { regionIds: [regionId] });
    }
  }

  // F1 can adopt a sibling region or promote a child of the edited region as a unit.
  const blocks = [...graph.regions.values()]
    .filter((region) => region.id !== regionId &&
      (region.parentId === parentId || region.parentId === regionId))
    .map(({ id }) => ({ id, members: graph.members.get(id)! }));
  return { ok: true as const, value: { allowed, blocks } };
}

function walk(
  start: StateId,
  allowed: ReadonlySet<StateId>,
  outgoing?: Adjacency,
  incoming?: Adjacency,
  visited = new Set<StateId>(),
): Set<StateId> {
  if (!allowed.has(start) || visited.has(start)) return visited;
  visited.add(start);
  const stack = [start];
  function visit(id: StateId) {
    if (!allowed.has(id) || visited.has(id)) return;
    visited.add(id);
    stack.push(id);
  }
  while (stack.length > 0) {
    const id = stack.pop()!;
    for (const edge of outgoing?.get(id) ?? []) visit(edge.target);
    for (const edge of incoming?.get(id) ?? []) visit(edge.source);
  }
  return visited;
}

function* incomingBoundary(members: ReadonlySet<StateId>, incoming: Adjacency) {
  for (const id of members) {
    for (const edge of incoming.get(id) ?? []) {
      if (!members.has(edge.source)) yield edge;
    }
  }
}

function overlapsPartially(block: ReadonlySet<StateId>, members: ReadonlySet<StateId>): boolean {
  let count = 0;
  for (const id of block) if (members.has(id)) count++;
  return count > 0 && count < block.size;
}

function scopeError(
  graph: GraphIndex,
  allowed: ReadonlySet<StateId>,
  ids: readonly StateId[],
): ReturnType<typeof fail> | undefined {
  const unknown = ids.filter((id) => !graph.outgoing.has(id));
  if (unknown.length) return fail('UNKNOWN_ID', 'Unknown state in the selection.', { stateIds: unknown });
  const outside = ids.filter((id) => !allowed.has(id));
  if (outside.length) return fail('PARENT_BOUNDARY', 'Selection crosses the parent region boundary.', {
    stateIds: outside,
  });
}

function findEntries(graph: GraphIndex, members: ReadonlySet<StateId>, incoming: readonly TransitionEdge[]) {
  const targets = new Set(incoming.map(({ target }) => target));
  if (targets.size > 1) return [];
  if (targets.size === 1) {
    const [target] = targets;
    return walk(target, members, graph.outgoing).size === members.size ? [target] : [];
  }

  // If an entry can reach every member, the last traversal root can too.
  // Every member that can reach that root is then also a legal entry.
  const visited = new Set<StateId>();
  let lastRoot = [...members][0];
  for (const id of members) {
    if (visited.has(id)) continue;
    lastRoot = id;
    walk(id, members, graph.outgoing, undefined, visited);
  }
  if (walk(lastRoot, members, graph.outgoing).size !== members.size) return [];
  const candidates = walk(lastRoot, members, undefined, graph.incoming);
  return [...members].filter((id) => candidates.has(id));
}

function validateMembership(graph: GraphIndex, scope: RegionScope, proposal: MembershipProposal): RegionValidation {
  const reject = (result: ReturnType<typeof fail>, entryCandidates: readonly StateId[] = []) =>
    ({ entryCandidates, result });
  const scoped = indexScope(graph, scope);
  if (!scoped.ok) return reject(scoped);
  const { allowed, blocks } = scoped.value;
  const { memberStateIds, entryStateId } = proposal;
  const members = new Set(memberStateIds);
  const outOfScope = scopeError(graph, allowed, memberStateIds);
  if (outOfScope) return reject(outOfScope);
  if (members.size === 0 || members.size !== memberStateIds.length) {
    return reject(fail('INVALID_MEMBERSHIP', 'A region needs at least one member and no duplicates.'));
  }
  const partial = blocks.filter((block) => overlapsPartially(block.members, members));
  if (partial.length) {
    return reject(fail('PARTIAL_OVERLAP', 'A selection must include an existing region in full or leave it out.', {
      regionIds: partial.map(({ id }) => id),
    }));
  }

  const [first] = members;
  const connected = walk(first, members, graph.outgoing, graph.incoming);
  if (connected.size !== members.size) {
    return reject(fail('DISCONNECTED', 'The selected states are not connected inside the region.', {
      stateIds: memberStateIds.filter((id) => !connected.has(id)),
    }));
  }

  const incoming = [...incomingBoundary(members, graph.incoming)];
  const entryCandidates = findEntries(graph, members, incoming);
  if (entryStateId !== null && !graph.outgoing.has(entryStateId)) {
    return reject(fail('UNKNOWN_ID', 'Unknown entry state.', { stateIds: [entryStateId] }), entryCandidates);
  }
  if (entryStateId !== null && !members.has(entryStateId)) {
    return reject(fail('INVALID_MEMBERSHIP', 'The entry state must belong to the region.', {
      stateIds: [entryStateId],
    }), entryCandidates);
  }
  const sideEdges = incoming.filter(({ target }) => target !== entryStateId);
  if ((entryStateId !== null && sideEdges.length > 0) ||
      (entryStateId === null && new Set(incoming.map(({ target }) => target)).size > 1)) {
    return reject(fail('SIDE_ENTRY', 'All external incoming transitions must target the same entry state.', {
      stateIds: [...new Set(sideEdges.map(({ target }) => target))],
      transitionIds: sideEdges.map(({ id }) => id),
    }), entryCandidates);
  }

  const entry = entryStateId ?? (entryCandidates.length === 1 ? entryCandidates[0] : undefined);
  if (entry === undefined && entryCandidates.length > 1) {
    return reject(fail('COMPLEX_REGION', 'The region has multiple legal entries. Select one explicitly.', {
      stateIds: entryCandidates,
    }), entryCandidates);
  }
  if (entry === undefined || !entryCandidates.includes(entry)) {
    const start = entry ?? incoming[0]?.target;
    const reachable = start === undefined ? new Set<StateId>() : walk(start, members, graph.outgoing);
    return reject(fail('DISCONNECTED', 'The region has members that cannot be reached from a single entry.', {
      stateIds: memberStateIds.filter((id) => !reachable.has(id)),
    }), entryCandidates);
  }
  return { entryCandidates, result: { ok: true, value: { entryStateId: entry, memberStateIds: [...members] } } };
}

export const regionValidation: RegionValidationApi = {
  validate(doc, scope, proposal) {
    const graph = indexGraph(doc);
    if (!graph.ok) return { entryCandidates: [], result: graph };
    return validateMembership(graph.value, scope, proposal);
  },

  maximalRegion(doc, request) {
    const indexed = indexGraph(doc);
    if (!indexed.ok) return indexed;
    const graph = indexed.value;
    const scoped = indexScope(graph, request);
    if (!scoped.ok) return scoped;
    const { allowed, blocks } = scoped.value;
    const { entryStateId, includeRegionId } = request;
    const rootError = scopeError(graph, allowed, [entryStateId]);
    if (rootError) return rootError;
    const required = blocks.find(({ id }) => id === includeRegionId);
    if (includeRegionId !== undefined) {
      const region = graph.regions.get(includeRegionId);
      if (!region) return fail('UNKNOWN_ID', 'Unknown region to enclose.', { regionIds: [includeRegionId] });
      if (!required || region.parentId !== request.parentId) {
        return fail('PARENT_BOUNDARY', 'An enclosure must adopt a region directly under its parent.', {
          regionIds: [includeRegionId],
        });
      }
      if (required.members.size === 0) {
        return fail('INVALID_MEMBERSHIP', 'The region to enclose has no members.', { regionIds: [includeRegionId] });
      }
    }

    let members = walk(entryStateId, allowed, graph.outgoing);
    const initial = members;
    const blockedRegions = new Set<RegionId>();
    const blockedEdges = new Set<string>();
    // Each deletion is mandatory in every legal subset of the current set.
    // Recheck until removing a branch or child can no longer expose another side entry.
    while (true) {
      const excluded = new Set<StateId>();
      for (const edge of incomingBoundary(members, graph.incoming)) {
        if (edge.target === entryStateId) continue;
        excluded.add(edge.target);
        blockedEdges.add(edge.id);
      }
      for (const block of blocks) {
        if (!overlapsPartially(block.members, members)) continue;
        blockedRegions.add(block.id);
        for (const id of block.members) excluded.add(id);
      }
      if (excluded.size === 0) break;
      const remaining = new Set([...members].filter((id) => !excluded.has(id)));
      members = walk(entryStateId, remaining, graph.outgoing);
    }

    const details = {
      stateIds: [...initial].filter((id) => !members.has(id)),
      transitionIds: [...blockedEdges],
      regionIds: [...blockedRegions],
    };
    if (!members.has(entryStateId) || (required && [...required.members].some((id) => !members.has(id)))) {
      return fail('COMPLEX_REGION', 'No legal region can retain the root and all required region members.', {
        ...details,
        stateIds: [...new Set([...details.stateIds, ...(required?.members ?? [])].filter((id) => !members.has(id)))],
        regionIds: [...new Set([...details.regionIds, ...(required ? [required.id] : [])])],
      });
    }

    const memberStateIds = doc.nodes.filter(({ id }) => members.has(id)).map(({ id }) => id);
    const result = validateMembership(graph, request, { entryStateId, memberStateIds }).result;
    if (result.ok && details.stateIds.length > 0) {
      return { ...result, diagnostics: [{
        code: 'COMPLEX_REGION',
        message: 'Region expansion stopped before side entries or incomplete child regions.',
        ...details,
      }] };
    }
    return result;
  },

  exportForPa(doc) {
    const indexed = indexGraph(doc);
    if (!indexed.ok) return indexed;
    const graph = indexed.value;
    let metadata;
    try {
      metadata = readHierarchyMetadata(doc);
    } catch (error) {
      return fail('STORAGE_ERROR', error instanceof Error ? error.message : String(error));
    }

    const regions: HierarchyRegion[] = [];
    // Legacy regions retain their IDs in parent/child references. Export only explicit entries.
    for (const [id, entryStateId] of Object.entries(metadata?.entryByRegionId ?? {})) {
      const region = graph.regions.get(id);
      const members = graph.members.get(id);
      if (!region || !members?.has(entryStateId)) {
        return fail('STORAGE_ERROR', 'A stored entry must belong to its region.', {
          regionIds: [id], stateIds: [entryStateId],
        });
      }
      const { parentId } = region;
      const checked = validateMembership(graph, { parentId, regionId: id }, {
        entryStateId, memberStateIds: [...members],
      }).result;
      if (!checked.ok) return { ok: false, error: { ...checked.error, regionIds: [id] } };
      const incomingTransitionIds: string[] = [];
      const outgoingTransitionIds: string[] = [];
      for (const edge of doc.edges) {
        const sourceInside = members.has(edge.source);
        const targetInside = members.has(edge.target);
        if (!sourceInside && targetInside) incomingTransitionIds.push(edge.id);
        if (sourceInside && !targetInside) outgoingTransitionIds.push(edge.id);
      }
      regions.push({
        id,
        parentId,
        childRegionIds: doc.regions.filter((child) => child.parentId === id).map((child) => child.id),
        ...checked.value,
        incomingTransitionIds,
        outgoingTransitionIds,
      });
    }
    return { ok: true, value: { regions, status: metadata?.paStatus ?? null } };
  },
};
