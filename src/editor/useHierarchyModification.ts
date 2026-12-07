import { useMemo, useState } from 'react';
import type { StateMachineDocument } from '../types/graph';
import type { HierarchyDiagnostic, MembershipSession, MembershipSessionApi, RegionId, StateId } from '../types/hierarchy';

export function useHierarchyModification(
  doc: StateMachineDocument | null,
  api: MembershipSessionApi,
  exportCandidate: (candidate: StateMachineDocument) => void,
  applyDocument: (updated: StateMachineDocument) => void,
  notify: (message: string) => void,
) {
  const [session, setSession] = useState<MembershipSession | null>(null);
  const [error, setError] = useState<HierarchyDiagnostic | null>(null);
  const eligibility = useMemo(
    () => doc && session ? api.eligibility(doc, session) : null,
    [api, doc, session],
  );

  const clear = () => {
    setSession(null);
    setError(null);
  };

  return {
    activeRegionId: session?.regionId ?? null,
    eligibility,
    diagnostics: session?.diagnostics ?? [],
    error,
    clear,
    begin(regionId: RegionId) {
      if (!doc || session) return;
      const result = api.begin(doc, regionId);
      setError(result.ok ? null : result.error);
      if (result.ok) setSession(result.value);
    },
    toggle(stateId: StateId) {
      if (!doc || !session) return;
      const result = api.toggle(doc, session, stateId);
      setError(result.ok ? null : result.error);
      if (result.ok) setSession(result.value);
    },
    accept() {
      if (!doc || !session) return;
      const result = api.accept(doc, session);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      try {
        exportCandidate(result.value.doc);
      } catch (cause) {
        setError({ code: 'STORAGE_ERROR', message: cause instanceof Error ? cause.message : String(cause) });
        return;
      }
      applyDocument(result.value.doc);
      clear();
      notify(['已接受修改並匯出 JSON。', ...(result.diagnostics ?? []).map(({ message }) => message)].join(' '));
    },
    reject() {
      if (!session) return;
      setSession(api.reject(session));
      setError(null);
      notify('已拒絕修改。');
    },
  };
}
