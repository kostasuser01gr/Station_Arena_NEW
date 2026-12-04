import type { AppState } from "../domain/models";

const STORAGE_KEY = "station-arena-new:v1";

export function loadState(): Partial<AppState> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveState(state: AppState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({locale:state.locale,theme:state.theme,dailyGoal:state.dailyGoal}));
  } catch {
    // The in-memory application remains usable when storage is unavailable.
  }
}

export function exportProgress(state: AppState) {
  const safe = { schema: 1, exportedAt: new Date().toISOString(), profile: state.profile, attempts: state.attempts, bookmarks: state.bookmarks };
  const blob = new Blob([JSON.stringify(safe, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "station-arena-new-progress.json";
  link.click();
  URL.revokeObjectURL(link.href);
}
