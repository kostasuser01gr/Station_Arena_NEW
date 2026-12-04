import type { Attempt, Mission, Question } from "../domain/models";

export function scoreAnswer(question: Question, correct: boolean, responseMs: number): number {
  if (!correct) return 0;
  const base = 80 + question.difficulty * 40;
  const speedRatio = Math.max(0, 1 - responseMs / (question.estimatedSeconds * 1000));
  return Math.round(base + speedRatio * 60);
}

export function masteryFor(categoryId: string, attempts: Attempt[]): number | null {
  const relevant = attempts.filter((attempt) => attempt.categoryId === categoryId).slice(-8);
  if (!relevant.length) return null;
  const weighted = relevant.reduce((sum, attempt, index) => sum + (attempt.correct ? 1 : 0) * (index + 1), 0);
  const maximum = relevant.reduce((sum, _, index) => sum + index + 1, 0);
  return Math.round((weighted / maximum) * 100);
}

export function missionProgress(mission: Mission, attempts: Attempt[]): number {
  if (mission.type === "attempts") return Math.min(mission.target, attempts.length);
  if (mission.type === "correct") return Math.min(mission.target, attempts.filter((a) => a.correct).length);
  return Math.min(mission.target, new Set(attempts.map((a) => a.categoryId)).size);
}

export function levelFromXp(xp: number) {
  const level = Math.floor(Math.sqrt(xp / 160)) + 1;
  const floor = Math.pow(level - 1, 2) * 160;
  const ceiling = Math.pow(level, 2) * 160;
  return { level, progress: Math.round(((xp - floor) / (ceiling - floor)) * 100), next: ceiling };
}

export function normalizeSearch(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("el-GR").trim();
}
