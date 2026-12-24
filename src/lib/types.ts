// Northstar's data model: related entities, not independent modules.
// Categories color-code everything. Projects (and goals, via `kind`) gather
// milestones, tasks, and calendar events. Habits keep one completion row per
// day so history is never overwritten. IDs are UUID strings everywhere, so
// local demo rows and Supabase rows share one shape.

export type CategoryColor = "navy" | "forest" | "sage" | "brown" | "gray";
export type Theme = "system" | "light" | "dark";

export interface Category { id: string; name: string; color: CategoryColor; isDemo: boolean }
export interface Project {
  id: string; title: string; kind: "project" | "goal"; description: string;
  status: "active" | "paused" | "done"; categoryId: string | null;
  targetDate: string | null; isDemo: boolean;
}
export interface Milestone {
  id: string; projectId: string; title: string; dueDate: string | null;
  completedAt: string | null; isDemo: boolean;
}
export interface Task {
  id: string; title: string; notes: string; status: "open" | "done";
  priority: "low" | "normal" | "high"; dueDate: string | null; focus: boolean;
  projectId: string | null; categoryId: string | null;
  completedAt: string | null; isDemo: boolean;
}
export interface Habit {
  id: string; name: string; description: string; targetPerWeek: number;
  categoryId: string | null; archived: boolean; isDemo: boolean;
}
export interface HabitCompletion { id: string; habitId: string; date: string; isDemo: boolean }
export interface CalEvent {
  id: string; title: string; notes: string; date: string;
  startTime: string | null; endTime: string | null; location: string;
  categoryId: string | null; projectId: string | null; isDemo: boolean;
}
export interface Reminder {
  id: string; title: string; date: string; time: string | null;
  taskId: string | null; done: boolean; isDemo: boolean;
}
export interface JournalEntry {
  id: string; date: string; title: string; body: string;
  mood: "low" | "quiet" | "steady" | "bright" | null; isDemo: boolean;
}

export interface NorthstarState {
  categories: Category[];
  projects: Project[];
  milestones: Milestone[];
  tasks: Task[];
  habits: Habit[];
  habitCompletions: HabitCompletion[];
  events: CalEvent[];
  reminders: Reminder[];
  journal: JournalEntry[];
  preferences: { name: string; theme: Theme };
  demoActive: boolean;
}

export const emptyState = (): NorthstarState => ({
  categories: [], projects: [], milestones: [], tasks: [], habits: [],
  habitCompletions: [], events: [], reminders: [], journal: [],
  preferences: { name: "", theme: "system" }, demoActive: false,
});

export const newId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
