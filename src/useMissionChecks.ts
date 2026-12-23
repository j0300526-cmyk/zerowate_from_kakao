import { useCallback, useEffect, useRef, useState } from "react";
import { guestId, request } from "./api/request";
import type { Mission, MissionsRecord } from "./types";

export type Check = { day: string; id: number; completed: boolean } & (
  | { kind: "personal"; submission: string }
  | { kind: "group" }
);

type Pending = Record<string, Check>;

// A just-added routine has a temporary row id. The category, label and
// date identify it both before and after the creation response arrives.
function key(change: Check) {
  return JSON.stringify([change.day, change.kind, change.id,
    change.kind === "personal" ? change.submission : null]);
}

export function applyPersonal(base: MissionsRecord, changes: Check[]) {
  const next = { ...base };
  for (const edit of changes) {
    if (edit.kind !== "personal" || !next[edit.day]) continue;
    next[edit.day] = next[edit.day].map(row =>
      row.missionId === edit.id && row.submission === edit.submission
        ? { ...row, completed: edit.completed } : row);
  }
  return next;
}

export function applyGroups(groups: Mission[], day: string | null, changes: Check[]) {
  return groups.map(group => {
    const change = changes.find(c => c.kind === "group" && c.day === day && c.id === group.id);
    return change ? { ...group, checked: change.completed } : group;
  });
}

function storageKey() {
  return "pending-checks:" + guestId();
}

function restore(): Pending {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey()) || "[]");
    if (Array.isArray(saved)) return Object.fromEntries(saved.map(change => [key(change), change]));
  } catch { /* Browser storage may be unavailable. */ }
  return {};
}

export function useMissionChecks(
  ready: boolean,
  onSaved: (changes: Check[]) => void,
  onError: (message: string) => void,
) {
  const [pending, setPending] = useState<Pending>(restore);
  const [sending, setSending] = useState(false);
  const saved = useRef(onSaved);
  saved.current = onSaved;

  const enqueue = useCallback((change: Check) => {
    setPending(prev => ({ ...prev, [key(change)]: change }));
  }, []);

  useEffect(() => {
    const edits = Object.values(pending);
    try {
      if (edits.length) sessionStorage.setItem(storageKey(), JSON.stringify(edits));
      else sessionStorage.removeItem(storageKey());
    } catch { /* The in-memory queue still works. */ }
    if (!ready || sending || edits.length === 0) return;

    const batch = edits.slice(0, 64);
    const timer = window.setTimeout(async () => {
      setSending(true);
      try {
        const result = await request<{ rejected: number[] }>("/checks", {
          method: "PATCH", body: JSON.stringify({ changes: batch }), keepalive: true,
        });
        saved.current(batch.filter((_, i) => !result.rejected.includes(i)));
        if (result.rejected.length) onError("일부 미션을 찾지 못해 해당 체크를 되돌렸어요.");
      } catch {
        onError("저장하지 못한 체크를 되돌렸어요. 다시 눌러 주세요.");
      } finally {
        // A newer tap on the same checkbox has a different object identity.
        // Only clear edits this exact request was responsible for.
        setPending(prev => {
          const next = { ...prev };
          for (const edit of batch) {
            if (next[key(edit)] === edit) delete next[key(edit)];
          }
          return next;
        });
        setSending(false);
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [pending, ready, sending, onError]);

  return { pending, enqueue };
}
