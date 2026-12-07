/** Static markup checks; the test environment is plain node (no DOM). */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { backend } from '../../src/editor/backend';
import { DiagramCanvas, type CanvasHandlers } from '../../src/editor/DiagramCanvas';
import type { Selection } from '../../src/editor/useDiagramInteraction';
import type { LayoutComparison, LayoutMetrics, StateMachineDocument } from '../../src/types/graph';
import { MetricsPanel } from '../../src/ui/MetricsPanel';
import { sampleDoc } from './sampleDoc';
import { nested } from '../fixtures/hierarchy';
import type { StateEligibility } from '../../src/types/hierarchy';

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
  modification?: { activeRegionId: string; eligibility: ReadonlyMap<string, StateEligibility> },
) =>
  renderToStaticMarkup(
    <DiagramCanvas
      graph={backend.projectVisibleGraph(doc)}
      viewport={{ x: 0, y: 0, scale: 1 }}
      selection={selection}
      mode="select"
      pendingSource={null}
      handlers={handlers}
      {...modification}
    />,
  );

const collapsedDoc = () => backend.toggleRegionCollapse(sampleDoc(), 'work', true);

describe('DiagramCanvas', () => {
  it('marks eligibility on state nodes and highlights only the active boundary', () => {
    const doc = nested(true);
    const html = draw(doc, null, {
      activeRegionId: 'outer',
      eligibility: new Map([
        ['S1', 'removable'],
        ['S2', 'fixed'],
        ['S3', 'addable'],
        ['S4', 'unavailable'],
        ['inner', 'removable'],
      ]),
    });
    expect(html).toContain('class="region modification-target" data-region-id="outer"');
    expect(html).toContain('class="region" data-region-id="inner"');
    expect(html).toContain('class="region-hit"');
    expect(html).toContain('data-node-id="S1" data-eligibility="removable"');
    expect(html).toContain('data-node-id="S2" data-eligibility="fixed"');
    expect(html).toContain('data-node-id="S3" data-eligibility="addable"');
    expect(html).toContain('data-node-id="S4" data-eligibility="unavailable"');
    expect(draw(doc)).not.toMatch(/data-eligibility|modification-target/);
    const collapsed = draw(backend.toggleRegionCollapse(doc, 'inner', true), null, {
      activeRegionId: 'outer',
      eligibility: new Map([['inner', 'removable']]),
    });
    expect(collapsed).toContain('class="node collapsed" data-node-id="inner"');
    expect(collapsed).not.toContain('data-eligibility');
  });

  it('draws expanded regions dashed, states as rectangles and edges with arrows', () => {
    const html = draw(sampleDoc());
    expect(html).toContain('stroke-dasharray="6 4"');
    expect(html).toContain('data-node-id="load"');
    expect(html).toContain('marker-end="url(#arrow)"');
    expect(html).not.toContain('<circle');
  });

  it('draws a collapsed region as a circle and hides its contents', () => {
    const html = draw(collapsedDoc());
    expect(html).toContain('<circle');
    expect(html).not.toContain('data-node-id="load"');
    expect(html).not.toContain('stroke-dasharray');
  });

  it('offers bend handles for a selected edge, but not for a redirected one', () => {
    const selection: Selection = { type: 'edge', id: 'leave', waypoint: null };
    expect(draw(sampleDoc(), selection)).toContain('class="waypoint"');
    expect(draw(collapsedDoc(), selection)).not.toContain('class="waypoint"');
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
