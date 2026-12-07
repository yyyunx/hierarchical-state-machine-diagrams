import { useCallback, useMemo, useRef, useState } from 'react';
import { backend } from './editor/backend';
import { DiagramCanvas } from './editor/DiagramCanvas';
import { createMembershipSessionApi } from './editor/membershipSession';
import { openPreset, presets } from './editor/presets';
import {
  openExternalGraph,
  openSavedDocument,
  runAutoLayout,
  trackLatestRequest,
  type OpenedDocument,
} from './editor/session';
import { useDiagramInteraction } from './editor/useDiagramInteraction';
import { useHierarchyModification } from './editor/useHierarchyModification';
import { createHierarchyModel, regionValidation } from './model';
import type { LayoutComparison, LayoutMetrics, StateMachineDocument } from './types/graph';
import type { StateEligibility } from './types/hierarchy';
import { MetricsPanel } from './ui/MetricsPanel';
import { Toolbar } from './ui/Toolbar';

const SAVE_FILE_NAME = 'state-machine-layout.json';
const hierarchyModel = createHierarchyModel(regionValidation);
const membershipSessions = createMembershipSessionApi(hierarchyModel, regionValidation);

const eligibilityLabels: Record<StateEligibility, string> = {
  removable: 'Removable',
  addable: 'Addable',
  fixed: 'Included but fixed',
  unavailable: 'Unavailable',
};

function downloadDocument(doc: StateMachineDocument) {
  const url = URL.createObjectURL(new Blob([backend.exportDocument(doc)], { type: 'application/json' }));
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = SAVE_FILE_NAME;
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

export function App() {
  const [doc, setDoc] = useState<StateMachineDocument | null>(null);
  const [comparison, setComparison] = useState<LayoutComparison | null>(null);
  const [status, setStatus] = useState({ text: '載入範例或匯入 JSON 開始。', isError: false });
  const notify = useCallback((text: string) => setStatus({ text, isError: false }), []);
  const modification = useHierarchyModification(doc, membershipSessions, downloadDocument, setDoc, notify);
  const isModifying = modification.activeRegionId !== null;
  const editor = useDiagramInteraction(doc, setDoc, notify, hierarchyModel, modification);
  const lastMetrics = useRef<LayoutMetrics | null>(null);
  // Defer O(E^2) metric recomputation while actively dragging so large graphs stay responsive.
  const metrics = useMemo(() => {
    if (!doc) {
      lastMetrics.current = null;
      return null;
    }
    if (editor.isDragging && lastMetrics.current) {
      return lastMetrics.current;
    }
    const evaluated = backend.evaluateLayout(doc);
    lastMetrics.current = evaluated;
    return evaluated;
  }, [doc, editor.isDragging]);

  const fail = (action: string, error: unknown) =>
    setStatus({ text: `${action}失敗：${error instanceof Error ? error.message : String(error)}`, isError: true });

  const open = (action: string, produce: () => OpenedDocument) => {
    try {
      const opened = produce();
      setDoc(opened.doc);
      setComparison(opened.comparison);
      modification.clear();
      editor.reset();
      editor.fitToView(opened.doc);
      notify(opened.notice ?? `${action}完成。`);
    } catch (error) {
      fail(action, error);
    }
  };

  const [startOpenRequest] = useState(trackLatestRequest);

  const openFile = (action: string, file: File, parse: (text: string) => OpenedDocument) => {
    // A file chosen earlier may finish reading later; it must not replace the newer choice.
    const isLatest = startOpenRequest();
    file.text().then(
      (text) => {
        if (isLatest()) open(action, () => parse(text));
      },
      (error: unknown) => {
        if (isLatest()) fail(action, error);
      },
    );
  };

  const loadPreset = (index: number) => {
    startOpenRequest(); // any file still being read is now out of date
    open('載入範例', () => openPreset(presets[index]));
  };

  const save = () => {
    if (!doc) return;
    try {
      downloadDocument(doc);
      notify(`已匯出 ${SAVE_FILE_NAME}。`);
    } catch (error) {
      fail('匯出 JSON', error);
    }
  };

  const modeHint =
    isModifying
      ? '點擊 State 修改成員。右鍵點擊高亮邊界以接受或拒絕修改。'
      : editor.mode === 'add-state'
      ? '點畫布放置新狀態（Esc 取消）'
      : editor.mode === 'add-transition'
        ? editor.pendingSource
          ? '再點目標節點；點同一個節點會建立自環（Esc 取消）'
          : '先點來源節點（Esc 取消）'
        : '拖曳節點或空白處、滾輪縮放；點連線後可拖轉折點，雙擊新增，右鍵或 Delete 刪除；右鍵點擊 State 或區域可建立階層；區域也可收合';

  return (
    <div className="app-shell">
      <header className="app-header">
        <h1>State Machine Diagram Layout Editor</h1>
      </header>
      <Toolbar
        presetNames={presets.map((preset) => preset.name)}
        hasDocument={doc !== null}
        isModifying={isModifying}
        mode={editor.mode}
        onLoadPreset={loadPreset}
        onImportExternal={(file) => openFile('匯入外部 JSON', file, openExternalGraph)}
        onSave={save}
        onLoadSaved={(file) => openFile('載入儲存檔', file, openSavedDocument)}
        onAutoLayout={() => doc && !isModifying && open('自動排版', () => runAutoLayout(doc))}
        onFitView={() => doc && editor.fitToView(doc)}
        onModeChange={editor.setMode}
      />
      <main className="app-main">
        <section className="canvas-area">
          <DiagramCanvas
            svgRef={editor.svgRef}
            graph={editor.graph}
            viewport={editor.viewport}
            selection={editor.selection}
            mode={editor.mode}
            pendingSource={editor.pendingSource}
            handlers={editor.handlers}
            activeRegionId={modification.activeRegionId}
            eligibility={modification.eligibility}
          />
          {!doc && <p className="canvas-hint">載入範例或匯入外部 JSON 開始</p>}
          {isModifying && (
            <ul className="modification-legend" aria-label="Modification Mode">
              {Object.entries(eligibilityLabels).map(([state, label]) => (
                <li key={state} className={`eligibility-${state}`}>{label}</li>
              ))}
            </ul>
          )}
          {editor.menu && (
            <div className="context-menu" role="menu" style={{ left: editor.menu.x, top: editor.menu.y }}
              onContextMenu={(event) => event.preventDefault()}>
              {isModifying ? (
                <>
                  <button type="button" role="menuitem" disabled>Modify Submachine</button>
                  <button type="button" role="menuitem" onClick={() => editor.runMenuAction('accept')}>Accept Update</button>
                  <button type="button" role="menuitem" onClick={() => editor.runMenuAction('reject')}>Reject Update</button>
                </>
              ) : editor.menu.target === 'state' ? (
                <button type="button" role="menuitem" onClick={() => editor.runMenuAction('rooted')}>
                  Create Submachine Rooted Here
                </button>
              ) : (
                <>
                  <button type="button" role="menuitem" onClick={() => editor.runMenuAction('enclosing')}>
                    Create Enclosing Submachine
                  </button>
                  <button type="button" role="menuitem" onClick={() => editor.runMenuAction('nested')}>
                    Create Nested Submachine
                  </button>
                  <button type="button" role="menuitem" disabled={!editor.menu.collapse}
                    onClick={() => editor.runMenuAction('modify')}>
                    Modify Submachine
                  </button>
                  <div className="context-menu-divider" role="separator" />
                  <button type="button" role="menuitem"
                    onClick={() => editor.runMenuAction(editor.menu?.target === 'region' && editor.menu.collapse ? 'collapse' : 'expand')}>
                    {editor.menu.collapse ? 'Collapse Region' : 'Expand Region'}
                  </button>
                </>
              )}
            </div>
          )}
        </section>
        <MetricsPanel current={metrics} comparison={comparison} />
      </main>
      <footer className="status-bar">
        <span role="status" className={status.isError || modification.error ? 'error' : undefined}>
          {[...new Set([
            ...(modification.error ? [modification.error.message] : []),
            ...modification.diagnostics.map(({ message }) => message),
          ])].join(' ') || status.text}
        </span>
        <span className="mode-hint">{modeHint}</span>
      </footer>
    </div>
  );
}
