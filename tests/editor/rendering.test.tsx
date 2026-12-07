/** Static markup checks; the test environment is plain node (no DOM). */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { backend } from '../../src/editor/backend';
import { DiagramCanvas, type CanvasHandlers, type DiagramCanvasProps } from '../../src/editor/DiagramCanvas';
import type { Selection } from '../../src/editor/useDiagramInteraction';
import type { LayoutComparison, LayoutMetrics, StateMachineDocument } from '../../src/types/graph';
import { MetricsPanel } from '../../src/ui/MetricsPanel';
import { nested } from '../fixtures/hierarchy';
import { sampleDoc } from './sampleDoc';

const noop = () => {};
const handlers: CanvasHandlers = {
  onBackgroundPointerDown: noop,
  onBackgroundContextMenu: noop,
  onRegionContextMenu: noop,
  onNodePointerDown: noop,
  onNodeContextMenu: noop,
  onEdgePointerDown: noop,
  onEdgeDoubleClick: noop,
  onWaypointPointerDown: noop,
  onWaypointContextMenu: noop,
};

const draw = (
  doc: StateMachineDocument,
  selection: Selection | null = null,
  activeRegionId?: DiagramCanvasProps['activeRegionId'],
  eligibility?: DiagramCanvasProps['eligibility'],
) =>
  renderToStaticMarkup(
    <DiagramCanvas
      graph={backend.projectVisibleGraph(doc)}
      viewport={{ x: 0, y: 0, scale: 1 }}
      selection={selection}
      mode="select"
      pendingSource={null}
      handlers={handlers}
      activeRegionId={activeRegionId}
      eligibility={eligibility}
    />,
  );

const collapsedDoc = () => backend.toggleRegionCollapse(sampleDoc(), 'work', true);

describe('DiagramCanvas', () => {
  it('marks eligibility on state nodes and highlights only the active boundary', () => {
    const doc = nested(true);
    const html = draw(doc, null, 'outer', new Map([
      ['S1', 'removable'],
      ['S2', 'fixed'],
      ['S3', 'addable'],
      ['S4', 'unavailable'],
    ]));
    expect(html).toContain('class="region-outline region-outline-active"');
    expect(html).toContain('data-node-id="S1" data-eligibility="removable"');
    expect(html).toContain('data-node-id="S2" data-eligibility="fixed"');
    expect(html).toContain('data-node-id="S3" data-eligibility="addable"');
    expect(html).toContain('data-node-id="S4" data-eligibility="unavailable"');
    expect(draw(doc)).not.toMatch(/data-eligibility|region-outline-active/);
    const collapsed = draw(backend.toggleRegionCollapse(doc, 'inner', true), null, 'outer',
      new Map([['inner', 'removable']]),
    );
    expect(collapsed).toContain('class="node collapsed" data-node-id="inner"');
    expect(collapsed).not.toContain('data-eligibility');
  });

  it('draws expanded regions with rounded dotted outlines, states as rectangles and edges with arrows', () => {
    const html = draw(sampleDoc());
    expect(html).toMatch(/<rect\b[^>]*\brx="10"[^>]*\bstroke-dasharray="0 5"[^>]*\bstroke-linecap="round"/);
    expect(html).toContain('data-node-id="load"');
    expect(html).toContain('marker-end="url(#arrow)"');
    expect(html).not.toContain('<circle');
  });

  it.each([
    { name: 'nested regions', createDoc: () => nested() },
    { name: 'equal-membership regions', createDoc: () => nested(true) },
  ])('draws $name parent first with their own committed bounds', ({ createDoc }) => {
    const fixture = createDoc();
    // Supply the child first so the assertion exercises the canvas sorting.
    const doc = { ...fixture, regions: [...fixture.regions].reverse() };
    const graph = backend.projectVisibleGraph(doc);
    const boundaries = [...draw(doc).matchAll(/data-region-id="([^"]+)"[^>]*>\s*<rect\b([^>]*)>/g)];

    expect(boundaries.map(([, id]) => id)).toEqual(['outer', 'inner']);
    for (const [, id, attributes] of boundaries) {
      const region = graph.regions.find((candidate) => candidate.id === id)!;
      expect(attributes).toContain(`x="${region.x}"`);
      expect(attributes).toContain(`y="${region.y}"`);
      expect(attributes).toContain(`width="${region.width}"`);
      expect(attributes).toContain(`height="${region.height}"`);
    }
  });

  it('uses an invisible continuous stroke along each outline without covering the region interior', () => {
    const html = draw(nested(true));
    const targets = [...html.matchAll(
      /data-region-id="([^"]+)"[^>]*>\s*<rect\b([^>]*)(?:\/>|><\/rect>)\s*<rect\b([^>]*)>/g,
    )];
    expect(targets.map(([, id]) => id)).toEqual(['outer', 'inner']);
    for (const [, , outline, hit] of targets) {
      expect(outline).toContain('pointer-events="none"');
      expect(hit).toContain('class="region-hit"');
      expect(hit).toContain('fill="none"');
      expect(hit).toContain('stroke="transparent"');
      expect(hit).toContain('stroke-width="10"');
      expect(hit).toContain('pointer-events="stroke"');
      expect(hit).not.toContain('stroke-dasharray');
      const geometry = /\s(?:x|y|width|height|rx)="[^"]+"/g;
      expect(hit.match(geometry)).toEqual(outline.match(geometry));
    }
    expect(html.lastIndexOf('class="region-hit"')).toBeLessThan(html.indexOf('data-edge-id='));
    expect(html.lastIndexOf('class="region-hit"')).toBeLessThan(html.indexOf('data-node-id='));
  });

  it('draws a collapsed region as a circle and hides its contents', () => {
    const html = draw(collapsedDoc());
    expect(html).toContain('<circle');
    expect(html).not.toContain('data-node-id="load"');
    expect(html).not.toContain('stroke-dasharray');
    expect(html).not.toContain('class="region-hit"');
  });

  it('offers bend handles for a selected edge, but not for a redirected one', () => {
    const selection: Selection = { type: 'edge', id: 'leave', waypoint: null };
    expect(draw(sampleDoc(), selection)).toContain('class="waypoint"');
    expect(draw(collapsedDoc(), selection)).not.toContain('class="waypoint"');
  });
});

describe('DiagramCanvas modification mode (mock rendering)', () => {
  const activeIds = (html: string) =>
    [...html.matchAll(/data-region-id="([^"]+)"[^>]*>\s*<rect\b[^>]*class="region-outline region-outline-active"/g)]
      .map(([, id]) => id);

  it('keeps normal outlines for omitted, null, unknown and hidden active IDs', () => {
    const doc = nested();
    const normal = draw(doc);
    expect(activeIds(normal)).toEqual([]);
    expect(draw(doc, null, null)).toBe(normal);
    expect(draw(doc, null, 'unknown')).toBe(normal);

    const collapsed = backend.toggleRegionCollapse(doc, 'outer', true);
    expect(draw(collapsed, null, 'inner')).toBe(draw(collapsed));
  });

  it.each([
    { name: 'nested regions', doc: nested() },
    { name: 'equal-membership regions', doc: nested(true) },
  ])('highlights each target by ID in $name without changing other SVG attributes', ({ doc }) => {
    const normal = draw(doc);
    for (const id of ['outer', 'inner']) {
      const active = draw(doc, null, id);
      expect(activeIds(active)).toEqual([id]);
      expect(active.replace(' region-outline-active', '')).toBe(normal);
    }
  });

  it('renders only committed bounds through proposal changes, failure, reject and accept', () => {
    // Mock O3 state. Only the committed document and active ID reach the canvas.
    const session = {
      committedDoc: nested(),
      activeId: 'inner',
      proposedMembers: ['S2', 'S3'],
    };
    const render = ({ committedDoc, activeId }: {
      committedDoc: StateMachineDocument;
      activeId: string | null;
    }) => draw(committedDoc, null, activeId);
    const normal = draw(session.committedDoc);
    const editing = render(session);
    expect(activeIds(editing)).toEqual(['inner']);
    expect(editing.replace(' region-outline-active', '')).toBe(normal);

    const added = { ...session, proposedMembers: ['S1', ...session.proposedMembers] };
    const removed = { ...session, proposedMembers: session.proposedMembers.slice(0, 1) };
    expect(render(added)).toBe(editing);
    expect(render(removed)).toBe(editing);

    const failedSave = { ...removed };
    expect(render(failedSave)).toBe(editing);
    expect(render({ ...failedSave, activeId: null })).toBe(normal);

    const committedDoc = {
      ...session.committedDoc,
      regions: session.committedDoc.regions.map((region) =>
        region.id === 'inner' ? { ...region, width: 120 } : region,
      ),
    };
    const accepted = render({ committedDoc, activeId: null });
    expect(activeIds(accepted)).toEqual([]);
    expect(accepted).not.toBe(normal);
    expect(accepted).toMatch(
      /data-region-id="inner"[^>]*>\s*<rect\b[^>]*width="120"[^>]*class="region-outline"[^<]*(?:<\/rect>)?\s*<rect\b[^>]*width="120"[^>]*class="region-hit"/,
    );
  });
});

describe('MetricsPanel', () => {
  const metrics: LayoutMetrics = {
    edgeCrossings: 2,
    nodeOverlaps: 0,
    totalEdgeLength: 100.4,
    totalBends: 3,
    boundingWidth: 10,
    boundingHeight: 10,
    boundingArea: 100,
    aspectRatio: 1,
  };

  it('shows the crossing reduction as a count and a percentage', () => {
    const comparison: LayoutComparison = {
      baseline: { ...metrics, edgeCrossings: 8 },
      optimized: metrics,
      crossingReductionCount: 6,
      crossingReductionPercent: 75,
    };
    const html = renderToStaticMarkup(<MetricsPanel current={metrics} comparison={comparison} />);
    expect(html).toContain('交叉減少 6（75.0%）');
  });

  it('explains why there is no comparison after loading a saved file', () => {
    const html = renderToStaticMarkup(<MetricsPanel current={metrics} comparison={null} />);
    expect(html).toContain('載入儲存檔不會執行排版');
  });
});
