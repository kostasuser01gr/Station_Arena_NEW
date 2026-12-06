export type Locale = "el" | "en";
export type Theme = "light" | "dark" | "oled" | "contrast";
export type RouteId = "home" | "learn" | "practice" | "arena" | "manual" | "analytics" | "settings" | "profile" | "team";

export interface PlayerProfile {
  id: string;
  displayName: string;
  createdAt: string;
}

export interface AnswerOption {
  id: string;
  text: { el: string; en: string };
}

export interface Question {
  id: string;
  revision: string;
  categoryId: string;
  difficulty: 1 | 2 | 3;
  type: "single-choice" | "scenario";
  prompt: { el: string; en: string };
  options: AnswerOption[];
  correctOptionId: string;
  explanation: { el: string; en: string };
  objective: { el: string; en: string };
  estimatedSeconds: number;
  verification: "demo" | "verified";
  brandApplicability: string[];
}

export interface LearningPath {
  id: string;
  number: number;
  title: { el: string; en: string };
  description: { el: string; en: string };
  icon: string;
  modules: number;
}

export interface Attempt {
  id: string;
  questionId: string;
  categoryId: string;
  correct: boolean;
  responseMs: number | null;
  points: number;
  completedAt: string;
}

export interface ManualArticle {
  id: string;
  category: string;
  title: { el: string; en: string };
  summary: { el: string; en: string };
  body: { el: string[]; en: string[] };
  revision: string;
  verification: "demo" | "verified";
  readMinutes: number;
}

export interface Mission {
  id: string;
  title: { el: string; en: string };
  description: { el: string; en: string };
  type: "attempts" | "correct" | "categories";
  target: number;
  xp: number;
}

export type AvatarColor = 'mint'|'blue'|'amber'|'violet';
export interface Preferences {locale:Locale;theme:Theme;dailyGoal:number;avatar:AvatarColor;shareContributions:boolean;revision:number;updatedAt:number;}

export interface AppState {
  profile: PlayerProfile | null;
  locale: Locale;
  theme: Theme;
  route: RouteId;
  practiceCategory: string;
  practiceReview: boolean;
  attempts: Attempt[];
  bookmarks: string[];
  recentArticles: string[];
  dailyGoal: number;
  preferences: Preferences | null;
  counts: {category:string;n:number}[];
  mastered: {id:string;category:string}[];
  totals: {attempts:number;correct:number;xp:number};
}
