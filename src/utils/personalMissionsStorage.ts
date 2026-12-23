import type { MissionsRecord } from "../types";
import { guestId, request } from "../api/request";

// The legacy app sometimes used Sunday as the storage key in Korea.
// Reconstruct each week from the saved start date, independent of browser timezone.
export async function loadHistory(initial?: MissionsRecord): Promise<MissionsRecord> {
  const marker = "routines-imported:" + guestId();
  if (!localStorage.getItem(marker)) {
    const records = new Map<string, {
      date: string; missionId: number; submission: string; completed: boolean;
    }>();
    const read = (key: string) => {
      try {
        return JSON.parse(localStorage.getItem(key) || "null");
      } catch {
        return null;
      }
    };
    const entries = (key: string) => {
      const data = read(key);
      return Array.isArray(data) ? data.filter(item =>
        Number.isInteger(item?.missionId) && item.missionId > 0 &&
        typeof item.submission === "string" && item.submission.trim() &&
        item.submission.length <= 200) : [];
    };
    const add = (date: string, item: any, completed: boolean) => {
      const key = date + "::" + item.submission;
      records.set(key, { date, missionId: item.missionId, submission: item.submission,
        completed: Boolean(completed || records.get(key)?.completed) });
    };
    for (const key of Object.keys(localStorage)) {
      if (/^personal_missions:[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(key)) {
        for (const item of entries(key)) add(key.split(":")[1], item, item.completed);
      }
      if (!key.startsWith("weekly_routines:")) continue;
      for (const item of entries(key)) {
        const day = new Date(item.startDate + "T00:00:00Z");
        const remaining = 7 - ((day.getUTCDay() + 6) % 7);
        for (let i = 0; i < remaining; i++) {
          const date = day.toISOString().slice(0, 10);
          const checks = read("weekly_routine_completion:" + date);
          add(date, item, checks?.[item.missionId + "::" + item.submission]);
          day.setUTCDate(day.getUTCDate() + 1);
        }
      }
    }
    if (records.size) {
      const result = await request<MissionsRecord>("/routines/import", {
        method: "POST", body: JSON.stringify(Array.from(records.values())),
      });
      localStorage.setItem(marker, "1");
      return result;
    }
    localStorage.setItem(marker, "1");
  }
  return initial ?? request<MissionsRecord>("/routines");
}
