import { createContext, useContext, useEffect, useMemo, useReducer } from "react";
import type { AppState, Attempt, Locale, PlayerProfile, RouteId, Theme, Preferences } from "../domain/models";
import type {ProfileData} from "../services/api";
import { acceptsPreferenceReceipt } from "../services/preference-receipt";
import { loadState, saveState } from "../services/storage";

type Action =
  | {type:"HYDRATE";data:ProfileData}
  | { type: "SET_PROFILE"; profile: PlayerProfile | null }
  | { type: "SET_ROUTE"; route: RouteId; category?: string; review?: boolean }
  | { type: "SET_LOCALE"; locale: Locale }
  | { type: "SET_THEME"; theme: Theme }
  | { type: "SET_PREFERENCES"; profileId: string; preferences: Preferences }
  | { type: "ADD_ATTEMPT"; attempt: Attempt }
  | { type: "TOGGLE_BOOKMARK"; id: string }
  | { type: "VIEW_ARTICLE"; id: string }
  | { type: "RESET_PROGRESS" };

const saved = loadState();
const initialState: AppState = {
  profile: null,
  locale: saved.locale ?? "el",
  theme: saved.theme ?? "dark",
  route: "home",
  practiceCategory: "",
  practiceReview: false,
  attempts: [],
  bookmarks: [],
  recentArticles: [],
  dailyGoal: 5,
  preferences: null,
  counts: [],
  mastered: [],
  totals: {attempts:0,correct:0,xp:0},
};

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "HYDRATE": return state.profile?.id===action.data.profile.id
      ? {...state,...action.data} : {...state,preferences:null,dailyGoal:5,bookmarks:[],recentArticles:[],...action.data};
    case "SET_PROFILE": return { ...state, profile: action.profile, preferences:null, dailyGoal:5, practiceCategory: "", practiceReview: false, attempts: [], counts: [], mastered: [], totals:{attempts:0,correct:0,xp:0}, bookmarks: [], recentArticles: [] };
    case "SET_ROUTE": return { ...state, route: action.route, practiceCategory: action.category ?? "", practiceReview: action.review ?? false };
    case "SET_LOCALE": return { ...state, locale: action.locale };
    case "SET_THEME": return { ...state, theme: action.theme };
    case "SET_PREFERENCES": return !acceptsPreferenceReceipt(state.profile?.id??null,action.profileId,state.preferences?.revision??null,action.preferences.revision)?state:{...state,preferences:action.preferences,locale:action.preferences.locale,theme:action.preferences.theme,dailyGoal:action.preferences.dailyGoal};
    case "ADD_ATTEMPT": return state.attempts.some(a=>a.id===action.attempt.id)?state:{ ...state, attempts: [...state.attempts, action.attempt].slice(-500), mastered: action.attempt.correct && !state.mastered.some(q=>q.id===action.attempt.questionId) ? [...state.mastered,{id:action.attempt.questionId,category:action.attempt.categoryId}] : state.mastered, totals:{attempts:state.totals.attempts+1,correct:state.totals.correct+Number(action.attempt.correct),xp:state.totals.xp+action.attempt.points} };
    case "TOGGLE_BOOKMARK": return { ...state, bookmarks: state.bookmarks.includes(action.id) ? state.bookmarks.filter((id) => id !== action.id) : [...state.bookmarks, action.id] };
    case "VIEW_ARTICLE": return { ...state, recentArticles: [action.id, ...state.recentArticles.filter((id) => id !== action.id)].slice(0, 8) };
    case "RESET_PROGRESS": return { ...state, attempts: [], bookmarks: [], recentArticles: [] };
  }
}

const AppContext = createContext<{ state: AppState; dispatch: React.Dispatch<Action> } | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  useEffect(() => saveState(state), [state]);
  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
    document.documentElement.lang = state.locale;
  }, [state.theme, state.locale]);
  const value = useMemo(() => ({ state, dispatch }), [state]);
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used inside AppProvider");
  return value;
}
