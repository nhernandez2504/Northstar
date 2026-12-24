// Northstar's data layer. One read (`getState`) returns the whole personal
// dataset; small typed mutations write one entity at a time and the client
// refetches. Two backends share this interface:
//
//   * Cloud — Supabase (PostgreSQL + auth) when VITE_SUPABASE_* env vars
//     are set AND a user is signed in. Rows are protected by row-level
//     security; see supabase/schema.sql.
//   * Local — localStorage, used when Supabase isn't configured, when
//     nobody is signed in, or when the user picks "continue with local
//     demo" on the sign-in screen. Starts with clearly labeled
//     demonstration data that Settings can clear.

import { supabase, supabaseConfigured } from "./supabase";
import { buildDemoData } from "./demo";
import { emptyState, newId, type NorthstarState, type Theme } from "./types";

export type { NorthstarState };
export { supabaseConfigured };

const MODE_KEY = "northstar:mode"; // "local" | "cloud"
const LOCAL_KEY = "northstar:local-state-v1";

export const getMode = (): "local" | "cloud" =>
  localStorage.getItem(MODE_KEY) === "local" ? "local" : "cloud";
export const setMode = (m: "local" | "cloud") => localStorage.setItem(MODE_KEY, m);

async function cloudUserId(): Promise<string | null> {
  if (!supabase || getMode() === "local") return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}
export async function currentUserEmail(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.user.email ?? null;
}

// --- Local backend -----------------------------------------------------------

interface LocalDoc { state: NorthstarState; demoSeeded: boolean }

function readLocal(): LocalDoc {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (raw) return JSON.parse(raw) as LocalDoc;
  } catch { /* fall through to a fresh doc */ }
  const doc: LocalDoc = { state: emptyState(), demoSeeded: false };
  if (!doc.demoSeeded) {
    Object.assign(doc.state, buildDemoData());
    doc.demoSeeded = true;
  }
  writeLocal(doc);
  return doc;
}
function writeLocal(doc: LocalDoc) {
  doc.state.demoActive = [doc.state.tasks, doc.state.projects, doc.state.habits, doc.state.events, doc.state.journal]
    .some((rows) => rows.some((r) => r.isDemo));
  localStorage.setItem(LOCAL_KEY, JSON.stringify(doc));
}
function mutateLocal<T>(fn: (doc: LocalDoc) => T): T {
  const doc = readLocal();
  const out = fn(doc);
  writeLocal(doc);
  return out;
}
const upsertLocal = <T extends { id: string }>(rows: T[], row: T): T => {
  const i = rows.findIndex((r) => r.id === row.id);
  if (i >= 0) rows[i] = { ...rows[i], ...row }; else rows.push(row);
  return row;
};

// --- Supabase backend --------------------------------------------------------
// Column names are snake_case in Postgres; the app speaks camelCase.

type Row = Record<string, unknown>;
const TABLES = {
  categories: "categories", projects: "projects", milestones: "milestones",
  tasks: "tasks", habits: "habits", habitCompletions: "habit_completions",
  events: "events", reminders: "reminders", journal: "journal_entries",
} as const;
type TableKey = keyof typeof TABLES;

const toRow = (obj: Row): Row => {
  const out: Row = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] = v;
  }
  return out;
};
const fromRow = (row: Row): Row => {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (["user_id", "created_at", "updated_at"].includes(k)) continue;
    out[k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
  }
  // Postgres time columns come back as HH:MM:SS; the app uses HH:MM.
  for (const k of ["startTime", "endTime", "time"]) {
    if (typeof out[k] === "string") out[k] = (out[k] as string).slice(0, 5);
  }
  return out;
};

function sb() {
  if (!supabase) throw new Error("Supabase is not configured.");
  return supabase;
}
async function sbSelect(key: TableKey): Promise<Row[]> {
  const { data, error } = await sb().from(TABLES[key]).select("*").order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => fromRow(r as Row));
}
async function sbUpsert(key: TableKey, userId: string, obj: Row): Promise<void> {
  const { error } = await sb().from(TABLES[key])
    .upsert({ ...toRow(obj), user_id: userId, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}
async function sbUpdate(key: TableKey, id: string, patch: Row): Promise<void> {
  const { error } = await sb().from(TABLES[key])
    .update({ ...toRow(patch), updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
}
async function sbDelete(key: TableKey, id: string): Promise<void> {
  const { error } = await sb().from(TABLES[key]).delete().eq("id", id);
  if (error) throw new Error(error.message);
}

async function cloudGetState(userId: string): Promise<NorthstarState> {
  const { data: prefs, error } = await sb().from("preferences").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!prefs) {
    // First sign-in: create preferences and lay down the demonstration data.
    const { error: insErr } = await sb().from("preferences")
      .insert({ user_id: userId, name: "", theme: "system", demo_seeded: true });
    if (insErr) throw new Error(insErr.message);
    await cloudInsertDemo(userId);
    return cloudGetState(userId);
  }
  const [categories, projects, milestones, tasks, habits, habitCompletions, events, reminders, journal] =
    await Promise.all((Object.keys(TABLES) as TableKey[]).map(sbSelect));
  const state = {
    categories, projects, milestones, tasks, habits, habitCompletions, events, reminders, journal,
    preferences: { name: prefs.name as string, theme: prefs.theme as Theme },
    demoActive: false,
  } as unknown as NorthstarState;
  state.demoActive = [state.tasks, state.projects, state.habits, state.events, state.journal]
    .some((rows) => rows.some((r) => r.isDemo));
  return state;
}

async function cloudInsertDemo(userId: string): Promise<void> {
  const demo = buildDemoData();
  const order: [TableKey, Row[]][] = [
    ["categories", demo.categories as unknown as Row[]],
    ["projects", demo.projects as unknown as Row[]],
    ["milestones", demo.milestones as unknown as Row[]],
    ["tasks", demo.tasks as unknown as Row[]],
    ["habits", demo.habits as unknown as Row[]],
    ["habitCompletions", demo.habitCompletions as unknown as Row[]],
    ["events", demo.events as unknown as Row[]],
    ["reminders", demo.reminders as unknown as Row[]],
    ["journal", demo.journal as unknown as Row[]],
  ];
  for (const [key, rows] of order) {
    if (!rows.length) continue;
    const { error } = await sb().from(TABLES[key])
      .insert(rows.map((r) => ({ ...toRow(r), user_id: userId })));
    if (error) throw new Error(error.message);
  }
}
async function cloudClearDemo(): Promise<void> {
  // FK cascades remove dependent demo rows; deleting in dependency order
  // keeps it correct even if a cascade rule changes.
  for (const key of ["habitCompletions", "reminders", "milestones", "tasks", "events", "journal", "habits", "projects", "categories"] as TableKey[]) {
    const { error } = await sb().from(TABLES[key]).delete().eq("is_demo", true);
    if (error) throw new Error(error.message);
  }
}

// --- Public API (same shape the UI was built against) ------------------------

type SaveArgs = Row & { id: string | null };

async function saveEntity(key: TableKey, args: SaveArgs, defaults: Row): Promise<{ id: string }> {
  const id = args.id ?? newId();
  const { id: _ignored, ...rest } = args;
  const obj: Row = { ...defaults, ...rest, id };
  if (!args.id) obj.isDemo = false; // edits keep the row's demo flag
  const userId = await cloudUserId();
  if (userId) await sbUpsert(key, userId, obj);
  else mutateLocal((doc) => upsertLocal(doc.state[key] as { id: string }[], obj as { id: string }));
  return { id };
}
async function patchEntity(key: TableKey, id: string, patch: Row): Promise<{ ok: true }> {
  const userId = await cloudUserId();
  if (userId) await sbUpdate(key, id, patch);
  else mutateLocal((doc) => {
    const row = (doc.state[key] as unknown as Row[]).find((r) => r.id === id);
    if (row) Object.assign(row, patch);
  });
  return { ok: true };
}
async function deleteEntity(key: TableKey, id: string, localCascade?: (s: NorthstarState) => void): Promise<{ ok: true }> {
  const userId = await cloudUserId();
  if (userId) await sbDelete(key, id); // FK rules cascade / set null
  else mutateLocal((doc) => {
    localCascade?.(doc.state);
    (doc.state[key] as { id: string }[]) =
      (doc.state[key] as { id: string }[]).filter((r) => r.id !== id);
  });
  return { ok: true };
}

export const api = {
  async getState(_args: Record<string, never> = {}): Promise<NorthstarState> {
    const userId = await cloudUserId();
    if (userId) return cloudGetState(userId);
    return structuredClone(readLocal().state);
  },

  saveTask: (a: SaveArgs) => saveEntity("tasks", a, {
    notes: "", status: "open", priority: "normal", dueDate: null, focus: false,
    projectId: null, categoryId: null, completedAt: null,
  }),
  setTaskDone: ({ id, done }: { id: string; done: boolean }) =>
    patchEntity("tasks", id, done
      ? { status: "done", completedAt: new Date().toISOString(), focus: false }
      : { status: "open", completedAt: null }),
  setTaskFocus: ({ id, focus }: { id: string; focus: boolean }) => patchEntity("tasks", id, { focus }),
  deleteTask: ({ id }: { id: string }) =>
    deleteEntity("tasks", id, (s) => { s.reminders = s.reminders.filter((r) => r.taskId !== id); }),

  saveProject: (a: SaveArgs) => saveEntity("projects", a, {
    kind: "project", description: "", status: "active", categoryId: null, targetDate: null,
  }),
  deleteProject: ({ id }: { id: string }) =>
    deleteEntity("projects", id, (s) => {
      s.milestones = s.milestones.filter((m) => m.projectId !== id);
      s.tasks.forEach((t) => { if (t.projectId === id) t.projectId = null; });
      s.events.forEach((e) => { if (e.projectId === id) e.projectId = null; });
    }),

  saveMilestone: (a: SaveArgs) => saveEntity("milestones", a, { dueDate: null, completedAt: null }),
  setMilestoneDone: ({ id, done }: { id: string; done: boolean }) =>
    patchEntity("milestones", id, { completedAt: done ? new Date().toISOString() : null }),
  deleteMilestone: ({ id }: { id: string }) => deleteEntity("milestones", id),

  saveHabit: (a: SaveArgs) => saveEntity("habits", a, {
    description: "", targetPerWeek: 7, categoryId: null, archived: false,
  }),
  deleteHabit: ({ id }: { id: string }) =>
    deleteEntity("habits", id, (s) => { s.habitCompletions = s.habitCompletions.filter((c) => c.habitId !== id); }),
  async setHabitDay({ habitId, date, done }: { habitId: string; date: string; done: boolean }) {
    const userId = await cloudUserId();
    if (userId) {
      if (done) {
        const { error } = await sb().from("habit_completions")
          .upsert({ id: newId(), user_id: userId, habit_id: habitId, date, is_demo: false },
            { onConflict: "habit_id,date", ignoreDuplicates: true });
        if (error) throw new Error(error.message);
      } else {
        const { error } = await sb().from("habit_completions").delete()
          .eq("habit_id", habitId).eq("date", date);
        if (error) throw new Error(error.message);
      }
    } else {
      mutateLocal((doc) => {
        const rows = doc.state.habitCompletions;
        const i = rows.findIndex((c) => c.habitId === habitId && c.date === date);
        if (done && i < 0) rows.push({ id: newId(), habitId, date, isDemo: false });
        if (!done && i >= 0) rows.splice(i, 1);
      });
    }
    return { ok: true as const };
  },

  saveEvent: (a: SaveArgs) => saveEntity("events", a, {
    notes: "", startTime: null, endTime: null, location: "", categoryId: null, projectId: null,
  }),
  deleteEvent: ({ id }: { id: string }) => deleteEntity("events", id),

  saveReminder: (a: SaveArgs) => saveEntity("reminders", a, { time: null, taskId: null, done: false }),
  setReminderDone: ({ id, done }: { id: string; done: boolean }) => patchEntity("reminders", id, { done }),
  deleteReminder: ({ id }: { id: string }) => deleteEntity("reminders", id),

  saveJournalEntry: (a: SaveArgs) => saveEntity("journal", a, { title: "", mood: null }),
  deleteJournalEntry: ({ id }: { id: string }) => deleteEntity("journal", id),

  saveCategory: (a: SaveArgs) => saveEntity("categories", a, { color: "sage" }),
  deleteCategory: ({ id }: { id: string }) =>
    deleteEntity("categories", id, (s) => {
      for (const rows of [s.tasks, s.projects, s.habits, s.events]) {
        rows.forEach((r) => { if (r.categoryId === id) r.categoryId = null; });
      }
    }),

  async setPreferences({ name, theme }: { name: string; theme: Theme }) {
    const userId = await cloudUserId();
    if (userId) {
      const { error } = await sb().from("preferences").upsert(
        { user_id: userId, name: name.trim(), theme, updated_at: new Date().toISOString() },
        { onConflict: "user_id" });
      if (error) throw new Error(error.message);
    } else {
      mutateLocal((doc) => { doc.state.preferences = { name: name.trim(), theme }; });
    }
    return { ok: true as const };
  },

  async clearDemoData(_args: Record<string, never> = {}) {
    const userId = await cloudUserId();
    if (userId) await cloudClearDemo();
    else mutateLocal((doc) => {
      const s = doc.state;
      const keep = <T extends { isDemo: boolean }>(rows: T[]) => rows.filter((r) => !r.isDemo);
      s.categories = keep(s.categories); s.projects = keep(s.projects);
      s.milestones = keep(s.milestones); s.tasks = keep(s.tasks);
      s.habits = keep(s.habits); s.habitCompletions = keep(s.habitCompletions);
      s.events = keep(s.events); s.reminders = keep(s.reminders); s.journal = keep(s.journal);
    });
    return { ok: true as const };
  },
  async restoreDemoData(_args: Record<string, never> = {}) {
    await api.clearDemoData({});
    const userId = await cloudUserId();
    if (userId) await cloudInsertDemo(userId);
    else mutateLocal((doc) => {
      const demo = buildDemoData();
      (Object.keys(demo) as (keyof typeof demo)[]).forEach((k) => {
        (doc.state[k] as unknown[]).push(...(demo[k] as unknown[]));
      });
      doc.demoSeeded = true;
    });
    return { ok: true as const };
  },
};
