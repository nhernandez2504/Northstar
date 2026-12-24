// Northstar — a personal almanac for tasks, goals and projects, habits, a
// calendar, and a journal. One query loads the whole (single-user) dataset;
// every control writes through the data layer in lib/api.ts (Supabase when
// signed in, localStorage otherwise) and refetches, so nothing on screen
// is decorative.

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, currentUserEmail, getMode, setMode, supabaseConfigured, type NorthstarState } from "./lib/api";
import { supabase } from "./lib/supabase";

type State = NorthstarState;
type Category = State["categories"][number];
type Project = State["projects"][number];
type Milestone = State["milestones"][number];
type Task = State["tasks"][number];
type Habit = State["habits"][number];
type CalEvent = State["events"][number];
type Reminder = State["reminders"][number];
type JournalEntry = State["journal"][number];
type View = "home" | "tasks" | "projects" | "habits" | "calendar" | "journal" | "settings";

type SheetState =
  | { kind: "task"; task?: Task; dueDate?: string; projectId?: string; focus?: boolean }
  | { kind: "project"; project?: Project; projectKind?: "project" | "goal" }
  | { kind: "milestone"; projectId: string; milestone?: Milestone }
  | { kind: "habit"; habit?: Habit }
  | { kind: "event"; event?: CalEvent; date?: string }
  | { kind: "reminder"; reminder?: Reminder; date?: string }
  | { kind: "journal"; entry?: JournalEntry; date?: string }
  | { kind: "category"; category?: Category }
  | null;

interface AppCtx {
  data: State;
  today: string;
  act: (fn: () => Promise<unknown>) => void;
  open: (sheet: SheetState) => void;
  go: (view: View) => void;
}

// --- Dates -----------------------------------------------------------------
// Calendar days are local YYYY-MM-DD strings throughout; noon anchors the
// arithmetic so daylight saving never shifts a day.

function localISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localISO(d);
}
function diffDays(a: string, b: string): number {
  return Math.round((new Date(`${a}T12:00:00`).getTime() - new Date(`${b}T12:00:00`).getTime()) / 86400000);
}
function fmt(iso: string, opts: Intl.DateTimeFormatOptions): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, opts);
}
const fmtDay = (iso: string) => fmt(iso, { weekday: "short", month: "short", day: "numeric" });
const fmtShort = (iso: string) => fmt(iso, { month: "short", day: "numeric" });

function relativeDay(iso: string, today: string): string {
  const n = diffDays(iso, today);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  if (n < 0) return `${-n} days ago`;
  if (n <= 6) return fmt(iso, { weekday: "long" });
  return fmtDay(iso);
}

function fmtTime(t: string | null): string {
  if (!t) return "";
  const [h = 0, m = 0] = t.split(":").map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

// --- Icons (quiet line drawings, no icon font) ------------------------------

const ICONS: Record<string, ReactNode> = {
  home: <><path d="M4 11 12 4l8 7" /><path d="M6 9.5V20h12V9.5" /><path d="M10 20v-5h4v5" /></>,
  tasks: <><path d="m3.5 6.5 1.6 1.6L8.5 4.5" /><path d="M12 6.5h8.5" /><path d="m3.5 12.5 1.6 1.6 3.4-3.6" /><path d="M12 12.5h8.5" /><path d="M12 18.5h8.5" /><circle cx="6" cy="18.5" r="1.6" /></>,
  compass: <><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5z" /></>,
  habits: <><path d="M12 21v-8" /><path d="M12 13c0-3.5-2.5-6-7-6 0 4.5 2.5 7 7 6Z" /><path d="M12 10c0-3 2-5.5 6.5-5.5 0 4-2 6.5-6.5 5.5Z" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="16" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  journal: <><path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5Z" /><path d="M5 19.5A1.5 1.5 0 0 1 6.5 18H19v3H6.5" /><path d="M9 8h6M9 11.5h4" /></>,
  settings: <><path d="M5 7h9M18 7h1M5 12h3M12 12h7M5 17h11M20 17h-1" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="17" r="2" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  x: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  pencil: <><path d="M15.5 4.5 19.5 8.5 9 19l-5 1 1-5Z" /><path d="m13.5 6.5 4 4" /></>,
  trash: <><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13" /></>,
  left: <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />,
  right: <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />,
  star: <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8Z" />,
  bell: <><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15Z" /><path d="M10 21a2.2 2.2 0 0 0 4 0" /></>,
  north: <><path d="M12 2.5 14 10l7.5 2-7.5 2-2 7.5L10 14l-7.5-2L10 10Z" /></>,
};

function Icon({ name, size = 20, filled = false }: { name: string; size?: number; filled?: boolean }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
      fill={filled ? "currentColor" : "none"} stroke="currentColor"
      strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round"
      className="shrink-0"
    >
      {ICONS[name]}
    </svg>
  );
}

// --- Small pieces ------------------------------------------------------------

const inputCls =
  "w-full rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]";
const labelCls = "mb-1.5 block text-xs font-semibold tracking-[0.08em] text-[var(--dim)] uppercase";

function CatDot({ category, size = 8 }: { category: Category | undefined; size?: number }) {
  if (!category) return null;
  return (
    <span
      aria-hidden="true" className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, background: `var(--cat-${category.color})` }}
    />
  );
}

function SectionHead({ title, aside, children }: { title: string; aside?: string; children?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3 border-b border-[var(--border)] pb-2">
      <h2 className="font-serif text-xl font-medium text-[var(--text)]">
        {title}
        {aside && <span className="ml-2.5 font-sans text-xs font-normal text-[var(--faint)]">{aside}</span>}
      </h2>
      {children}
    </div>
  );
}

function TextButton({ children, onClick, label }: { children: ReactNode; onClick: () => void; label?: string }) {
  return (
    <button
      type="button" onClick={onClick} aria-label={label}
      className="inline-flex items-center gap-1 px-1 py-1 text-sm font-medium text-[var(--accent)]"
    >
      {children}
    </button>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-4 font-serif text-base text-[var(--dim)] italic">{children}</p>;
}

function ProgressLine({ done, total, color }: { done: number; total: number; color?: string }) {
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <div className="h-[5px] w-full overflow-hidden rounded-full bg-[var(--surface-2)]" role="img" aria-label={`${done} of ${total}`}>
      <div
        className="h-full rounded-full transition-[width] duration-300"
        style={{ width: `${pct}%`, background: color ?? "var(--accent)" }}
      />
    </div>
  );
}

function RoundCheck({ done, onToggle, label, size = 24 }: {
  done: boolean; onToggle: () => void; label: string; size?: number;
}) {
  return (
    <button
      type="button" onClick={onToggle} aria-label={label} aria-pressed={done}
      className="grid shrink-0 place-items-center rounded-full transition-colors"
      style={{
        width: Math.max(size, 36), height: Math.max(size, 36), margin: -6,
      }}
    >
      <span
        className="grid place-items-center rounded-full border-[1.5px] transition-colors"
        style={{
          width: size, height: size,
          borderColor: done ? "var(--accent)" : "var(--faint)",
          background: done ? "var(--accent)" : "transparent",
          color: "var(--on-accent)",
        }}
      >
        {done && <Icon name="check" size={size - 9} />}
      </span>
    </button>
  );
}

function TaskRow({ ctx, task, showProject = true }: { ctx: AppCtx; task: Task; showProject?: boolean }) {
  const { data, today } = ctx;
  const project = data.projects.find((p) => p.id === task.projectId);
  const category = data.categories.find((c) => c.id === task.categoryId);
  const done = task.status === "done";
  const overdue = !done && task.dueDate !== null && task.dueDate < today;
  const meta: ReactNode[] = [];
  if (task.dueDate && !done) {
    meta.push(
      <span key="due" style={overdue ? { color: "var(--warn)", fontWeight: 600 } : undefined}>
        {overdue ? `Overdue · ${fmtShort(task.dueDate)}` : relativeDay(task.dueDate, today)}
      </span>,
    );
  }
  if (done && task.completedAt) meta.push(<span key="done">Done {fmtShort(localISO(new Date(task.completedAt)))}</span>);
  if (showProject && project) meta.push(<span key="proj">{project.title}</span>);
  if (task.priority === "high" && !done) meta.push(<span key="pri" className="font-semibold text-[var(--text)]">High</span>);

  return (
    <div className="flex items-center gap-3 py-2">
      <RoundCheck
        done={done}
        label={done ? `Reopen “${task.title}”` : `Mark “${task.title}” done`}
        onToggle={() => ctx.act(() => api.setTaskDone({ id: task.id, done: !done }))}
      />
      <button type="button" className="min-w-0 flex-1 py-0.5 text-left" onClick={() => ctx.open({ kind: "task", task })}>
        <span className={`flex items-baseline gap-2 text-base ${done ? "text-[var(--faint)] line-through" : "text-[var(--text)]"}`}>
          <CatDot category={category} />
          <span>{task.title}</span>
        </span>
        {meta.length > 0 && (
          <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-[var(--dim)]">
            {meta.map((m, i) => (
              <span key={i} className="flex items-center gap-2">
                {i > 0 && <span aria-hidden="true" className="text-[var(--faint)]">·</span>}
                {m}
              </span>
            ))}
          </span>
        )}
      </button>
      {!done && (
        <button
          type="button"
          aria-label={task.focus ? `Take “${task.title}” out of today's priorities` : `Make “${task.title}” one of today's priorities`}
          aria-pressed={task.focus}
          onClick={() => ctx.act(() => api.setTaskFocus({ id: task.id, focus: !task.focus }))}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full"
          style={{ color: task.focus ? "var(--cat-brown)" : "var(--faint)" }}
        >
          <Icon name="star" size={17} filled={task.focus} />
        </button>
      )}
    </div>
  );
}

function habitDoneOn(data: State, habitId: string, date: string): boolean {
  return data.habitCompletions.some((c) => c.habitId === habitId && c.date === date);
}

function habitStreak(data: State, habitId: string, today: string): number {
  let cursor = habitDoneOn(data, habitId, today) ? today : addDays(today, -1);
  let streak = 0;
  while (habitDoneOn(data, habitId, cursor) && streak < 365) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

// --- Sheets and forms --------------------------------------------------------

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Close" onClick={onClose} className="fade-in absolute inset-0 bg-black/45" />
      <div className="sheet-in relative max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[20px] bg-[var(--surface)] px-5 pt-5 pb-safe-offset-6 sm:rounded-[20px] sm:pb-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="font-serif text-2xl font-medium text-[var(--text)]">{title}</h2>
          <button
            type="button" onClick={onClose} aria-label={`Close ${title}`}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--dim)]"
          >
            <Icon name="x" size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function SaveRow({ label, error }: { label: string; error?: string }) {
  return (
    <div className="mt-5">
      {error && <p role="alert" className="mb-2 text-sm" style={{ color: "var(--warn)" }}>{error}</p>}
      <button
        type="submit"
        className="w-full rounded-[12px] bg-[var(--accent)] px-4 py-3 text-base font-semibold text-[var(--on-accent)]"
      >
        {label}
      </button>
    </div>
  );
}

function DeleteRow({ what, onDelete }: { what: string; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button
        type="button" onClick={() => setConfirming(true)}
        className="mt-4 inline-flex items-center gap-1.5 px-1 py-2 text-sm font-medium"
        style={{ color: "var(--warn)" }}
      >
        <Icon name="trash" size={15} /> Delete {what}
      </button>
    );
  }
  return (
    <div className="mt-4 flex items-center gap-3 rounded-[12px] bg-[var(--surface-2)] px-3.5 py-3">
      <p className="flex-1 text-sm text-[var(--text)]">Delete {what} for good?</p>
      <button type="button" onClick={() => setConfirming(false)} className="px-2 py-1.5 text-sm font-medium text-[var(--dim)]">
        Keep it
      </button>
      <button type="button" onClick={onDelete} className="px-2 py-1.5 text-sm font-semibold" style={{ color: "var(--warn)" }}>
        Delete
      </button>
    </div>
  );
}

function CategorySelect({ data, value, onChange, label = "Category" }: {
  data: State; value: string | null; onChange: (v: string | null) => void; label?: string;
}) {
  return (
    <div>
      <label className={labelCls} htmlFor={`cat-${label}`}>{label}</label>
      <select
        id={`cat-${label}`} className={inputCls} value={value ?? ""}
        onChange={(e) => onChange(e.target.value ? e.target.value : null)}
      >
        <option value="">None</option>
        {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </div>
  );
}

function ProjectSelect({ data, value, onChange }: {
  data: State; value: string | null; onChange: (v: string | null) => void;
}) {
  return (
    <div>
      <label className={labelCls} htmlFor="project-select">Project or goal</label>
      <select
        id="project-select" className={inputCls} value={value ?? ""}
        onChange={(e) => onChange(e.target.value ? e.target.value : null)}
      >
        <option value="">None</option>
        {data.projects.filter((p) => p.status !== "done").map((p) => (
          <option key={p.id} value={p.id}>{p.title}</option>
        ))}
      </select>
    </div>
  );
}

function TaskForm({ ctx, sheet, close }: {
  ctx: AppCtx; sheet: Extract<SheetState, { kind: "task" }>; close: () => void;
}) {
  const t = sheet.task;
  const [title, setTitle] = useState(t?.title ?? "");
  const [notes, setNotes] = useState(t?.notes ?? "");
  const [dueDate, setDueDate] = useState(t?.dueDate ?? sheet.dueDate ?? "");
  const [priority, setPriority] = useState<Task["priority"]>(t?.priority ?? "normal");
  const [focus, setFocus] = useState(t?.focus ?? sheet.focus ?? false);
  const [projectId, setProjectId] = useState<string | null>(t?.projectId ?? sheet.projectId ?? null);
  const [categoryId, setCategoryId] = useState<string | null>(t?.categoryId ?? null);
  const [error, setError] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { setError("Give the task a title first."); return; }
    ctx.act(() => api.saveTask({
      id: t?.id ?? null, title: title.trim(), notes, priority,
      dueDate: dueDate || null, focus, projectId, categoryId,
    }));
    close();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="task-title">Task</label>
        <input id="task-title" className={inputCls} value={title}
          onChange={(e) => setTitle(e.target.value)} placeholder="What needs doing?" autoFocus={!t} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="task-due">Due date</label>
          <input id="task-due" type="date" className={inputCls} value={dueDate}
            onChange={(e) => setDueDate(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="task-priority">Priority</label>
          <select id="task-priority" className={inputCls} value={priority}
            onChange={(e) => setPriority(e.target.value as Task["priority"])}>
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
          </select>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <ProjectSelect data={ctx.data} value={projectId} onChange={setProjectId} />
        <CategorySelect data={ctx.data} value={categoryId} onChange={setCategoryId} />
      </div>
      <div>
        <label className={labelCls} htmlFor="task-notes">Notes</label>
        <textarea id="task-notes" className={inputCls} rows={3} value={notes}
          onChange={(e) => setNotes(e.target.value)} placeholder="Anything future you will want to know" />
      </div>
      <label className="flex cursor-pointer items-center gap-3 py-1 text-base text-[var(--text)]">
        <input type="checkbox" checked={focus} onChange={(e) => setFocus(e.target.checked)}
          className="h-5 w-5 accent-[var(--accent)]" />
        One of today's priorities
      </label>
      <SaveRow label={t ? "Save task" : "Add task"} error={error} />
      {t && <DeleteRow what="this task" onDelete={() => { ctx.act(() => api.deleteTask({ id: t.id })); close(); }} />}
    </form>
  );
}

function ProjectForm({ ctx, sheet, close }: {
  ctx: AppCtx; sheet: Extract<SheetState, { kind: "project" }>; close: () => void;
}) {
  const p = sheet.project;
  const [title, setTitle] = useState(p?.title ?? "");
  const [kind, setKind] = useState<Project["kind"]>(p?.kind ?? sheet.projectKind ?? "project");
  const [description, setDescription] = useState(p?.description ?? "");
  const [status, setStatus] = useState<Project["status"]>(p?.status ?? "active");
  const [categoryId, setCategoryId] = useState<string | null>(p?.categoryId ?? null);
  const [targetDate, setTargetDate] = useState(p?.targetDate ?? "");
  const [error, setError] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { setError("Give it a title first."); return; }
    ctx.act(() => api.saveProject({
      id: p?.id ?? null, title: title.trim(), kind, description, status, categoryId,
      targetDate: targetDate || null,
    }));
    close();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Kind">
        {(["project", "goal"] as const).map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
            className="rounded-[10px] border px-3 py-2.5 text-sm font-semibold capitalize"
            style={kind === k
              ? { background: "var(--accent)", color: "var(--on-accent)", borderColor: "var(--accent)" }
              : { color: "var(--dim)", borderColor: "var(--border)" }}>
            {k}
          </button>
        ))}
      </div>
      <p className="-mt-2 text-xs text-[var(--dim)]">
        {kind === "goal" ? "A direction with milestones along the way." : "A body of work with a finish line."}
      </p>
      <div>
        <label className={labelCls} htmlFor="project-title">Title</label>
        <input id="project-title" className={inputCls} value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={kind === "goal" ? "Run a half marathon" : "Portfolio website"} autoFocus={!p} />
      </div>
      <div>
        <label className={labelCls} htmlFor="project-desc">Why it matters</label>
        <textarea id="project-desc" className={inputCls} rows={3}
          value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <CategorySelect data={ctx.data} value={categoryId} onChange={setCategoryId} />
        <div>
          <label className={labelCls} htmlFor="project-target">Target date</label>
          <input id="project-target" type="date" className={inputCls} value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)} />
        </div>
      </div>
      <div>
        <label className={labelCls} htmlFor="project-status">Status</label>
        <select id="project-status" className={inputCls} value={status}
          onChange={(e) => setStatus(e.target.value as Project["status"])}>
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="done">Done</option>
        </select>
      </div>
      <SaveRow label={p ? "Save" : kind === "goal" ? "Add goal" : "Add project"} error={error} />
      {p && <DeleteRow what={`this ${p.kind}`} onDelete={() => { ctx.act(() => api.deleteProject({ id: p.id })); close(); }} />}
    </form>
  );
}

function MilestoneForm({ ctx, sheet, close }: {
  ctx: AppCtx; sheet: Extract<SheetState, { kind: "milestone" }>; close: () => void;
}) {
  const m = sheet.milestone;
  const [title, setTitle] = useState(m?.title ?? "");
  const [dueDate, setDueDate] = useState(m?.dueDate ?? "");
  const [error, setError] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { setError("Give the milestone a title first."); return; }
    ctx.act(() => api.saveMilestone({
      id: m?.id ?? null, projectId: sheet.projectId, title: title.trim(), dueDate: dueDate || null,
    }));
    close();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="milestone-title">Milestone</label>
        <input id="milestone-title" className={inputCls} value={title}
          onChange={(e) => setTitle(e.target.value)} placeholder="A point worth marking" autoFocus={!m} />
      </div>
      <div>
        <label className={labelCls} htmlFor="milestone-due">By when</label>
        <input id="milestone-due" type="date" className={inputCls} value={dueDate}
          onChange={(e) => setDueDate(e.target.value)} />
      </div>
      <SaveRow label={m ? "Save milestone" : "Add milestone"} error={error} />
      {m && <DeleteRow what="this milestone" onDelete={() => { ctx.act(() => api.deleteMilestone({ id: m.id })); close(); }} />}
    </form>
  );
}

function HabitForm({ ctx, sheet, close }: {
  ctx: AppCtx; sheet: Extract<SheetState, { kind: "habit" }>; close: () => void;
}) {
  const h = sheet.habit;
  const [name, setName] = useState(h?.name ?? "");
  const [description, setDescription] = useState(h?.description ?? "");
  const [target, setTarget] = useState(h?.targetPerWeek ?? 7);
  const [categoryId, setCategoryId] = useState<string | null>(h?.categoryId ?? null);
  const [archived, setArchived] = useState(h?.archived ?? false);
  const [error, setError] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError("Name the habit first."); return; }
    ctx.act(() => api.saveHabit({
      id: h?.id ?? null, name: name.trim(), description, targetPerWeek: target, categoryId, archived,
    }));
    close();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="habit-name">Habit</label>
        <input id="habit-name" className={inputCls} value={name}
          onChange={(e) => setName(e.target.value)} placeholder="Morning walk" autoFocus={!h} />
      </div>
      <div>
        <label className={labelCls} htmlFor="habit-desc">What counts</label>
        <input id="habit-desc" className={inputCls} value={description}
          onChange={(e) => setDescription(e.target.value)} placeholder="Twenty minutes counts, even slow ones" />
      </div>
      <div>
        <span className={labelCls}>Days a week you're aiming for</span>
        <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Weekly target">
          {[1, 2, 3, 4, 5, 6, 7].map((n) => (
            <button key={n} type="button" onClick={() => setTarget(n)} aria-pressed={target === n}
              aria-label={`${n} ${n === 1 ? "day" : "days"} a week`}
              className="rounded-[10px] border py-2.5 text-sm font-semibold"
              style={target === n
                ? { background: "var(--accent)", color: "var(--on-accent)", borderColor: "var(--accent)" }
                : { color: "var(--dim)", borderColor: "var(--border)" }}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <CategorySelect data={ctx.data} value={categoryId} onChange={setCategoryId} />
      {h && (
        <label className="flex cursor-pointer items-center gap-3 py-1 text-base text-[var(--text)]">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)}
            className="h-5 w-5 accent-[var(--accent)]" />
          Rest this habit for a while
        </label>
      )}
      <SaveRow label={h ? "Save habit" : "Add habit"} error={error} />
      {h && <DeleteRow what="this habit and its history" onDelete={() => { ctx.act(() => api.deleteHabit({ id: h.id })); close(); }} />}
    </form>
  );
}

function EventForm({ ctx, sheet, close }: {
  ctx: AppCtx; sheet: Extract<SheetState, { kind: "event" }>; close: () => void;
}) {
  const ev = sheet.event;
  const [title, setTitle] = useState(ev?.title ?? "");
  const [date, setDate] = useState(ev?.date ?? sheet.date ?? ctx.today);
  const [startTime, setStartTime] = useState(ev?.startTime ?? "");
  const [endTime, setEndTime] = useState(ev?.endTime ?? "");
  const [location, setLocation] = useState(ev?.location ?? "");
  const [notes, setNotes] = useState(ev?.notes ?? "");
  const [categoryId, setCategoryId] = useState<string | null>(ev?.categoryId ?? null);
  const [projectId, setProjectId] = useState<string | null>(ev?.projectId ?? null);
  const [error, setError] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { setError("Give the event a title first."); return; }
    if (!date) { setError("Pick a date."); return; }
    if (startTime && endTime && endTime <= startTime) { setError("The end time needs to come after the start."); return; }
    ctx.act(() => api.saveEvent({
      id: ev?.id ?? null, title: title.trim(), notes, date,
      startTime: startTime || null, endTime: endTime || null, location, categoryId, projectId,
    }));
    close();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="event-title">Event</label>
        <input id="event-title" className={inputCls} value={title}
          onChange={(e) => setTitle(e.target.value)} placeholder="Dentist, dinner, focus block…" autoFocus={!ev} />
      </div>
      <div>
        <label className={labelCls} htmlFor="event-date">Date</label>
        <input id="event-date" type="date" className={inputCls} value={date}
          onChange={(e) => setDate(e.target.value)} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="event-start">Starts</label>
          <input id="event-start" type="time" className={inputCls} value={startTime}
            onChange={(e) => setStartTime(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="event-end">Ends</label>
          <input id="event-end" type="time" className={inputCls} value={endTime}
            onChange={(e) => setEndTime(e.target.value)} />
        </div>
      </div>
      <div>
        <label className={labelCls} htmlFor="event-location">Where</label>
        <input id="event-location" className={inputCls} value={location}
          onChange={(e) => setLocation(e.target.value)} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <ProjectSelect data={ctx.data} value={projectId} onChange={setProjectId} />
        <CategorySelect data={ctx.data} value={categoryId} onChange={setCategoryId} />
      </div>
      <div>
        <label className={labelCls} htmlFor="event-notes">Notes</label>
        <textarea id="event-notes" className={inputCls} rows={2} value={notes}
          onChange={(e) => setNotes(e.target.value)} />
      </div>
      <SaveRow label={ev ? "Save event" : "Add event"} error={error} />
      {ev && <DeleteRow what="this event" onDelete={() => { ctx.act(() => api.deleteEvent({ id: ev.id })); close(); }} />}
    </form>
  );
}

function ReminderForm({ ctx, sheet, close }: {
  ctx: AppCtx; sheet: Extract<SheetState, { kind: "reminder" }>; close: () => void;
}) {
  const r = sheet.reminder;
  const [title, setTitle] = useState(r?.title ?? "");
  const [date, setDate] = useState(r?.date ?? sheet.date ?? ctx.today);
  const [time, setTime] = useState(r?.time ?? "");
  const [error, setError] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { setError("Say what to remember first."); return; }
    if (!date) { setError("Pick a date."); return; }
    ctx.act(() => api.saveReminder({
      id: r?.id ?? null, title: title.trim(), date, time: time || null, taskId: r?.taskId ?? null,
    }));
    close();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="reminder-title">Remember to</label>
        <input id="reminder-title" className={inputCls} value={title}
          onChange={(e) => setTitle(e.target.value)} placeholder="Water the plants" autoFocus={!r} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="reminder-date">Date</label>
          <input id="reminder-date" type="date" className={inputCls} value={date}
            onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="reminder-time">Time</label>
          <input id="reminder-time" type="time" className={inputCls} value={time}
            onChange={(e) => setTime(e.target.value)} />
        </div>
      </div>
      <p className="text-xs text-[var(--dim)]">
        Reminders live in Northstar for now — they'll be waiting on Home and Calendar, but they can't
        buzz your phone yet.
      </p>
      <SaveRow label={r ? "Save reminder" : "Add reminder"} error={error} />
      {r && <DeleteRow what="this reminder" onDelete={() => { ctx.act(() => api.deleteReminder({ id: r.id })); close(); }} />}
    </form>
  );
}

const MOODS = ["low", "quiet", "steady", "bright"] as const;

function JournalForm({ ctx, sheet, close }: {
  ctx: AppCtx; sheet: Extract<SheetState, { kind: "journal" }>; close: () => void;
}) {
  const j = sheet.entry;
  const [date, setDate] = useState(j?.date ?? sheet.date ?? ctx.today);
  const [title, setTitle] = useState(j?.title ?? "");
  const [body, setBody] = useState(j?.body ?? "");
  const [mood, setMood] = useState<JournalEntry["mood"]>(j?.mood ?? null);
  const [error, setError] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) { setError("Write a little first — a sentence counts."); return; }
    if (!date) { setError("Pick a date."); return; }
    ctx.act(() => api.saveJournalEntry({ id: j?.id ?? null, date, title: title.trim(), body: body.trim(), mood }));
    close();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="journal-date">Date</label>
          <input id="journal-date" type="date" className={inputCls} value={date}
            onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="journal-title">Title, if it wants one</label>
          <input id="journal-title" className={inputCls} value={title}
            onChange={(e) => setTitle(e.target.value)} />
        </div>
      </div>
      <div>
        <span className={labelCls}>The weather inside</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Mood">
          {MOODS.map((m) => (
            <button key={m} type="button" aria-pressed={mood === m}
              onClick={() => setMood(mood === m ? null : m)}
              className="rounded-full border px-3.5 py-2 text-sm font-medium capitalize"
              style={mood === m
                ? { background: "var(--accent)", color: "var(--on-accent)", borderColor: "var(--accent)" }
                : { color: "var(--dim)", borderColor: "var(--border)" }}>
              {m}
            </button>
          ))}
        </div>
      </div>
      <div>
        <label className={labelCls} htmlFor="journal-body">Entry</label>
        <textarea id="journal-body" rows={9} value={body}
          onChange={(e) => setBody(e.target.value)} autoFocus={!j}
          className={`${inputCls} font-serif text-lg leading-relaxed`}
          placeholder="What actually happened today, and what did it feel like?" />
      </div>
      <SaveRow label={j ? "Save entry" : "Keep this entry"} error={error} />
      {j && <DeleteRow what="this entry" onDelete={() => { ctx.act(() => api.deleteJournalEntry({ id: j.id })); close(); }} />}
    </form>
  );
}

function CategoryForm({ ctx, sheet, close }: {
  ctx: AppCtx; sheet: Extract<SheetState, { kind: "category" }>; close: () => void;
}) {
  const c = sheet.category;
  const [name, setName] = useState(c?.name ?? "");
  const [color, setColor] = useState<Category["color"]>(c?.color ?? "sage");
  const [error, setError] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError("Name the category first."); return; }
    ctx.act(() => api.saveCategory({ id: c?.id ?? null, name: name.trim(), color }));
    close();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="category-name">Category</label>
        <input id="category-name" className={inputCls} value={name}
          onChange={(e) => setName(e.target.value)} placeholder="Writing" autoFocus={!c} />
      </div>
      <div>
        <span className={labelCls}>Color</span>
        <div className="flex gap-2" role="group" aria-label="Category color">
          {(["navy", "forest", "sage", "brown", "gray"] as const).map((col) => (
            <button key={col} type="button" onClick={() => setColor(col)} aria-pressed={color === col}
              aria-label={`${col} color`}
              className="grid h-11 w-11 place-items-center rounded-full border-2"
              style={{ borderColor: color === col ? "var(--text)" : "transparent" }}>
              <span className="h-7 w-7 rounded-full" style={{ background: `var(--cat-${col})` }} />
            </button>
          ))}
        </div>
      </div>
      <SaveRow label={c ? "Save category" : "Add category"} error={error} />
      {c && <DeleteRow what="this category" onDelete={() => { ctx.act(() => api.deleteCategory({ id: c.id })); close(); }} />}
    </form>
  );
}

// --- Home ---------------------------------------------------------------------

function greeting(hour: number): string {
  if (hour < 5) return "Up late";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  if (hour < 22) return "Good evening";
  return "Good night";
}

function openTasks(data: State): Task[] {
  return data.tasks.filter((t) => t.status === "open");
}

function todaysPriorities(data: State, today: string): Task[] {
  return openTasks(data)
    .filter((t) => t.focus || (t.dueDate !== null && t.dueDate <= today))
    .sort((a, b) =>
      Number(b.focus) - Number(a.focus) ||
      (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
      a.id.localeCompare(b.id));
}

function QuickAdd({ ctx }: { ctx: AppCtx }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) { setError("Type the task first."); return; }
    ctx.act(() => api.saveTask({
      id: null, title: text.trim(), notes: "", priority: "normal",
      dueDate: ctx.today, focus: true, projectId: null, categoryId: null,
    }));
    setText("");
    setError("");
  };
  return (
    <form onSubmit={submit} className="mt-3">
      <div className="flex items-center gap-2 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] pr-1.5 pl-3.5 focus-within:border-[var(--accent)]">
        <span className="text-[var(--faint)]"><Icon name="plus" size={17} /></span>
        <input
          aria-label="Quick-add a task for today"
          value={text} onChange={(e) => { setText(e.target.value); setError(""); }}
          placeholder="Add something for today…"
          className="min-w-0 flex-1 bg-transparent py-3 text-base text-[var(--text)] outline-none placeholder:text-[var(--faint)]"
        />
        <button type="submit" className="shrink-0 rounded-[10px] bg-[var(--accent)] px-3.5 py-2 text-sm font-semibold text-[var(--on-accent)]">
          Add
        </button>
      </div>
      {error && <p role="alert" className="mt-1.5 text-sm" style={{ color: "var(--warn)" }}>{error}</p>}
    </form>
  );
}

function HomeView({ ctx }: { ctx: AppCtx }) {
  const { data, today } = ctx;
  const now = new Date();
  const priorities = todaysPriorities(data, today);
  const habits = data.habits.filter((h) => !h.archived);
  const habitsDone = habits.filter((h) => habitDoneOn(data, h.id, today)).length;
  const todayEvents = data.events.filter((e) => e.date === today)
    .sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));
  const todayReminders = data.reminders.filter((r) => !r.done && r.date <= today);
  const active = data.projects.filter((p) => p.status === "active");

  const deadlines = useMemo(() => {
    const horizon = addDays(today, 14);
    const taskItems = openTasks(data)
      .filter((t) => t.dueDate !== null && t.dueDate > today && t.dueDate <= horizon)
      .map((t) => ({ key: `t${t.id}`, date: t.dueDate as string, title: t.title, kind: "Task", task: t as Task | null, projectTitle: data.projects.find((p) => p.id === t.projectId)?.title }));
    const milestoneItems = data.milestones
      .filter((m) => !m.completedAt && m.dueDate !== null && m.dueDate > today && m.dueDate <= horizon)
      .map((m) => ({ key: `m${m.id}`, date: m.dueDate as string, title: m.title, kind: "Milestone", task: null, projectTitle: data.projects.find((p) => p.id === m.projectId)?.title }));
    return [...taskItems, ...milestoneItems].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
  }, [data, today]);

  const weekAgo = addDays(today, -6);
  const doneThisWeek = data.tasks.filter(
    (t) => t.completedAt && localISO(new Date(t.completedAt)) >= weekAgo,
  ).length;
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const habitSlots = habits.reduce((sum, h) => sum + Math.min(h.targetPerWeek, 7), 0);
  const habitHits = habits.reduce(
    (sum, h) => sum + Math.min(last7.filter((d) => habitDoneOn(data, h.id, d)).length, h.targetPerWeek), 0,
  );
  const habitPct = habitSlots === 0 ? null : Math.round((habitHits / habitSlots) * 100);
  const name = data.preferences.name;

  return (
    <div>
      <header className="pt-2 pb-7">
        <div className="flex items-start justify-between gap-4">
          <p className="flex items-center gap-2 text-xs font-semibold tracking-[0.14em] text-[var(--dim)] uppercase">
            <span style={{ color: "var(--cat-brown)" }}><Icon name="north" size={14} filled /></span>
            {fmt(today, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
          </p>
          <button type="button" onClick={() => ctx.go("settings")} aria-label="Settings and about Northstar"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--dim)] lg:hidden">
            <Icon name="settings" size={19} />
          </button>
        </div>
        <h1 className="mt-3 font-serif text-4xl leading-[1.08] font-medium text-[var(--text)] sm:text-5xl">
          {greeting(now.getHours())}{name ? `, ${name}` : ""}.
        </h1>
        <p className="mt-3 max-w-xl font-serif text-lg leading-relaxed text-[var(--dim)]">
          {priorities.length === 0
            ? "Nothing is asking for today yet. The day is yours to shape."
            : priorities.length === 1
              ? "One thing carries the day. Start there, and let the rest arrange itself."
              : `${priorities.length} things carry the day. Everything else can wait its turn.`}
          {doneThisWeek > 0 && ` You've finished ${doneThisWeek} ${doneThisWeek === 1 ? "task" : "tasks"} this week`}
          {habitPct !== null && doneThisWeek > 0 && ` and kept ${habitPct}% of your habit rhythm`}
          {doneThisWeek > 0 && "."}
        </p>
      </header>

      {data.demoActive && (
        <div className="mb-7 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
          <p className="min-w-0 flex-1 text-sm text-[var(--dim)]">
            This is <strong className="font-semibold text-[var(--text)]">demonstration data</strong> — a sample life so
            every screen has something real to show. Edit anything, or clear it all when you're ready to make it yours.
          </p>
          <TextButton onClick={() => ctx.go("settings")}>Start fresh</TextButton>
        </div>
      )}

      <div className="grid gap-x-10 gap-y-9 lg:grid-cols-5">
        <div className="space-y-9 lg:col-span-3">
          <section aria-label="Today's priorities">
            <SectionHead title="Today's priorities" aside={priorities.length ? `${priorities.length} open` : undefined}>
              <TextButton onClick={() => ctx.go("tasks")}>All tasks</TextButton>
            </SectionHead>
            {priorities.length === 0
              ? <Empty>A clear page. Star a task, or add the first one below.</Empty>
              : <div className="divide-y divide-[var(--border)]/60">
                  {priorities.map((t) => <TaskRow key={t.id} ctx={ctx} task={t} />)}
                </div>}
            <QuickAdd ctx={ctx} />
            {todayReminders.length > 0 && (
              <div className="mt-4 space-y-1.5">
                {todayReminders.map((r) => (
                  <div key={r.id} className="flex items-center gap-2.5 text-sm text-[var(--dim)]">
                    <span style={{ color: "var(--cat-brown)" }}><Icon name="bell" size={15} /></span>
                    <button type="button" className="min-w-0 flex-1 py-1 text-left"
                      onClick={() => ctx.open({ kind: "reminder", reminder: r })}>
                      {r.title}{r.time ? ` · ${fmtTime(r.time)}` : ""}{r.date < today ? ` · from ${fmtShort(r.date)}` : ""}
                    </button>
                    <button type="button" className="shrink-0 px-2 py-1.5 text-sm font-medium text-[var(--accent)]"
                      aria-label={`Mark reminder “${r.title}” handled`}
                      onClick={() => ctx.act(() => api.setReminderDone({ id: r.id, done: true }))}>
                      Done
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section aria-label="Upcoming deadlines">
            <SectionHead title="Coming due" aside="next two weeks" />
            {deadlines.length === 0
              ? <Empty>No deadlines on the horizon. Enjoy the quiet.</Empty>
              : <ul className="divide-y divide-[var(--border)]/60">
                  {deadlines.map((item) => (
                    <li key={item.key}>
                      <button
                        type="button" className="flex w-full items-baseline gap-4 py-2.5 text-left"
                        onClick={() => (item.task ? ctx.open({ kind: "task", task: item.task }) : ctx.go("projects"))}
                      >
                        <span className="w-[86px] shrink-0 text-xs font-semibold tracking-wide text-[var(--dim)] uppercase">
                          {relativeDay(item.date, today)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-base text-[var(--text)]">{item.title}</span>
                          <span className="text-xs text-[var(--dim)]">
                            {item.kind}{item.projectTitle ? ` · ${item.projectTitle}` : ""}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>}
          </section>
        </div>

        <div className="space-y-9 lg:col-span-2">
          <section aria-label="Today's habits">
            <SectionHead title="Habits" aside={habits.length ? `${habitsDone} of ${habits.length} today` : undefined}>
              <TextButton onClick={() => ctx.go("habits")}>The week</TextButton>
            </SectionHead>
            {habits.length === 0
              ? <Empty>No habits yet. One small, kind one is a fine start.</Empty>
              : <div className="space-y-0.5">
                  {habits.map((h) => {
                    const done = habitDoneOn(data, h.id, today);
                    const streak = habitStreak(data, h.id, today);
                    return (
                      <div key={h.id} className="flex items-center gap-3 py-1.5">
                        <RoundCheck
                          done={done}
                          label={done ? `Unmark ${h.name} for today` : `Mark ${h.name} done for today`}
                          onToggle={() => ctx.act(() => api.setHabitDay({ habitId: h.id, date: today, done: !done }))}
                        />
                        <button type="button" className="min-w-0 flex-1 py-0.5 text-left" onClick={() => ctx.go("habits")}>
                          <span className={`block truncate text-base ${done ? "text-[var(--dim)]" : "text-[var(--text)]"}`}>{h.name}</span>
                        </button>
                        {streak > 1 && <span className="shrink-0 text-xs text-[var(--faint)]">{streak} days running</span>}
                      </div>
                    );
                  })}
                </div>}
          </section>

          <section aria-label="Today on the calendar">
            <SectionHead title="On the calendar">
              <TextButton onClick={() => ctx.go("calendar")}>Calendar</TextButton>
            </SectionHead>
            {todayEvents.length === 0
              ? <Empty>Nothing scheduled today.</Empty>
              : <ul className="space-y-1">
                  {todayEvents.map((e) => (
                    <li key={e.id}>
                      <button type="button" className="flex w-full items-baseline gap-3.5 py-1.5 text-left"
                        onClick={() => ctx.open({ kind: "event", event: e })}>
                        <span className="w-[64px] shrink-0 text-sm font-semibold text-[var(--dim)]">
                          {e.startTime ? fmtTime(e.startTime) : "All day"}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2 text-base text-[var(--text)]">
                            <CatDot category={data.categories.find((c) => c.id === e.categoryId)} />
                            <span className="truncate">{e.title}</span>
                          </span>
                          {e.location && <span className="text-xs text-[var(--dim)]">{e.location}</span>}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>}
          </section>
        </div>
      </div>

      <section aria-label="Active projects and goals" className="mt-10">
        <SectionHead title="In motion" aside={active.length ? `${active.length} active` : undefined}>
          <TextButton onClick={() => ctx.go("projects")}>Goals &amp; projects</TextButton>
        </SectionHead>
        {active.length === 0
          ? <Empty>Nothing in motion. A goal with one milestone is enough to begin.</Empty>
          : <div className="grid gap-3 sm:grid-cols-2">
              {active.map((p) => {
                const miles = data.milestones.filter((m) => m.projectId === p.id);
                const reached = miles.filter((m) => m.completedAt).length;
                const next = miles.find((m) => !m.completedAt);
                const category = data.categories.find((c) => c.id === p.categoryId);
                return (
                  <button key={p.id} type="button" onClick={() => ctx.go("projects")}
                    className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-4 text-left">
                    <span className="flex items-center gap-2 text-xs font-semibold tracking-[0.1em] text-[var(--dim)] uppercase">
                      <CatDot category={category} />
                      {p.kind}{category ? ` · ${category.name}` : ""}
                      {p.targetDate && <span className="ml-auto font-normal tracking-normal normal-case">by {fmtShort(p.targetDate)}</span>}
                    </span>
                    <span className="mt-1.5 block font-serif text-xl leading-snug font-medium text-[var(--text)]">{p.title}</span>
                    <span className="mt-3 block">
                      <ProgressLine done={reached} total={miles.length}
                        color={category ? `var(--cat-${category.color})` : undefined} />
                    </span>
                    <span className="mt-2 block truncate text-xs text-[var(--dim)]">
                      {miles.length === 0
                        ? "No milestones yet"
                        : next
                          ? `${reached} of ${miles.length} milestones · next, ${next.title}`
                          : "Every milestone reached"}
                    </span>
                  </button>
                );
              })}
            </div>}
      </section>
    </div>
  );
}

// --- Tasks ----------------------------------------------------------------------

function PageHead({ title, lede, children }: { title: string; lede?: string; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3 pt-2 pb-6">
      <div className="min-w-0">
        <h1 className="font-serif text-4xl font-medium text-[var(--text)]">{title}</h1>
        {lede && <p className="mt-1.5 max-w-lg font-serif text-base text-[var(--dim)] italic">{lede}</p>}
      </div>
      {children}
    </header>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--on-accent)]">
      <Icon name="plus" size={15} /> {label}
    </button>
  );
}

function Chip({ active, onClick, children, label }: {
  active: boolean; onClick: () => void; children: ReactNode; label?: string;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} aria-label={label}
      className="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-medium whitespace-nowrap"
      style={active
        ? { background: "var(--text)", color: "var(--bg)", borderColor: "var(--text)" }
        : { color: "var(--dim)", borderColor: "var(--border)", background: "var(--surface)" }}>
      {children}
    </button>
  );
}

type TaskFilter = "today" | "upcoming" | "all" | "done";

function TasksView({ ctx }: { ctx: AppCtx }) {
  const { data, today } = ctx;
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const matches = (t: Task) =>
    (categoryId === null || t.categoryId === categoryId) &&
    (!search.trim() || `${t.title} ${t.notes}`.toLowerCase().includes(search.trim().toLowerCase()));

  const groups: { title: string; tasks: Task[] }[] = useMemo(() => {
    const open = openTasks(data).filter(matches);
    const byDue = (a: Task, b: Task) =>
      (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
      ({ high: 0, normal: 1, low: 2 })[a.priority] - ({ high: 0, normal: 1, low: 2 })[b.priority] ||
      a.id.localeCompare(b.id);
    if (filter === "today") {
      return [{ title: "Today", tasks: todaysPriorities(data, today).filter(matches) }];
    }
    if (filter === "done") {
      const done = data.tasks.filter((t) => t.status === "done" && matches(t))
        .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
      return [{ title: "Finished", tasks: done }];
    }
    if (filter === "upcoming") {
      return [{
        title: "Upcoming",
        tasks: open.filter((t) => t.dueDate !== null && t.dueDate > today).sort(byDue),
      }];
    }
    const week = addDays(today, 7);
    return [
      { title: "Overdue", tasks: open.filter((t) => t.dueDate !== null && t.dueDate < today).sort(byDue) },
      { title: "Today", tasks: open.filter((t) => t.dueDate === today || (t.focus && (t.dueDate === null || t.dueDate >= today))).sort(byDue) },
      { title: "Next seven days", tasks: open.filter((t) => !t.focus && t.dueDate !== null && t.dueDate > today && t.dueDate <= week).sort(byDue) },
      { title: "Later", tasks: open.filter((t) => !t.focus && t.dueDate !== null && t.dueDate > week).sort(byDue) },
      { title: "No date yet", tasks: open.filter((t) => !t.focus && t.dueDate === null).sort(byDue) },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, today, filter, categoryId, search]);

  const visible = groups.filter((g) => g.tasks.length > 0);
  const openCount = openTasks(data).length;

  return (
    <div>
      <PageHead title="Tasks" lede={openCount ? `${openCount} open. Star the few that carry today; the rest can hold still.` : "Everything's finished, or nothing's started. Either way, a clean page."}>
        <AddButton label="New task" onClick={() => ctx.open({ kind: "task" })} />
      </PageHead>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter tasks">
        {([["all", "Everything"], ["today", "Today"], ["upcoming", "Upcoming"], ["done", "Finished"]] as const).map(([f, label]) => (
          <Chip key={f} active={filter === f} onClick={() => setFilter(f)}>{label}</Chip>
        ))}
      </div>
      {data.categories.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Filter by category">
          <Chip active={categoryId === null} onClick={() => setCategoryId(null)}>All categories</Chip>
          {data.categories.map((c) => (
            <Chip key={c.id} active={categoryId === c.id} onClick={() => setCategoryId(categoryId === c.id ? null : c.id)}>
              <CatDot category={c} /> {c.name}
            </Chip>
          ))}
        </div>
      )}
      <input
        type="search" aria-label="Search tasks" value={search} onChange={(e) => setSearch(e.target.value)}
        placeholder="Search tasks…"
        className="mt-3 w-full rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-base text-[var(--text)] outline-none placeholder:text-[var(--faint)] focus:border-[var(--accent)] sm:max-w-sm"
      />

      <div className="mt-7 space-y-8">
        {visible.length === 0 && (
          <Empty>
            {search || categoryId !== null
              ? "Nothing matches that. Loosen the filter and it'll come back."
              : filter === "done"
                ? "Nothing finished yet — the first checkmark is the sweetest."
                : "Nothing here. Add a task and give it a date, or don't — undated is honest too."}
          </Empty>
        )}
        {visible.map((group) => (
          <section key={group.title} aria-label={group.title}>
            <SectionHead title={group.title} aside={`${group.tasks.length}`} />
            <div className="divide-y divide-[var(--border)]/60">
              {group.tasks.map((t) => <TaskRow key={t.id} ctx={ctx} task={t} />)}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

// --- Goals & projects ------------------------------------------------------------

function ProjectCard({ ctx, project }: { ctx: AppCtx; project: Project }) {
  const { data, today } = ctx;
  const [showTasks, setShowTasks] = useState(false);
  const miles = data.milestones.filter((m) => m.projectId === project.id);
  const reached = miles.filter((m) => m.completedAt).length;
  const tasks = data.tasks.filter((t) => t.projectId === project.id);
  const open = tasks.filter((t) => t.status === "open");
  const category = data.categories.find((c) => c.id === project.categoryId);
  const quiet = project.status !== "active";

  return (
    <article className="rounded-[18px] border border-[var(--border)] bg-[var(--surface)] p-5"
      style={quiet ? { opacity: 0.72 } : undefined}>
      <div className="flex items-start justify-between gap-3">
        <p className="flex items-center gap-2 text-xs font-semibold tracking-[0.1em] text-[var(--dim)] uppercase">
          <CatDot category={category} />
          {category?.name ?? project.kind}
          {project.status === "paused" && <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 tracking-normal normal-case">Paused</span>}
          {project.status === "done" && <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 tracking-normal normal-case">Done</span>}
        </p>
        <button type="button" aria-label={`Edit “${project.title}”`}
          onClick={() => ctx.open({ kind: "project", project })}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--faint)]">
          <Icon name="pencil" size={16} />
        </button>
      </div>
      <h3 className="mt-1 font-serif text-2xl leading-tight font-medium text-[var(--text)]">{project.title}</h3>
      {project.description && (
        <p className="mt-1.5 font-serif text-base leading-relaxed text-[var(--dim)]">{project.description}</p>
      )}
      <div className="mt-4">
        <ProgressLine done={reached} total={miles.length}
          color={category ? `var(--cat-${category.color})` : undefined} />
        <p className="mt-1.5 text-xs text-[var(--dim)]">
          {miles.length === 0 ? "No milestones yet" : `${reached} of ${miles.length} milestones reached`}
          {project.targetDate && ` · target ${fmtDay(project.targetDate)}${project.targetDate >= today ? `, ${diffDays(project.targetDate, today)} days out` : ""}`}
        </p>
      </div>

      {miles.length > 0 && (
        <div className="mt-3 space-y-0.5">
          {miles.map((m) => {
            const done = m.completedAt !== null;
            return (
              <div key={m.id} className="flex items-center gap-2.5 py-1">
                <RoundCheck size={20} done={done}
                  label={done ? `Put milestone “${m.title}” back ahead` : `Mark milestone “${m.title}” reached`}
                  onToggle={() => ctx.act(() => api.setMilestoneDone({ id: m.id, done: !done }))} />
                <button type="button" className="min-w-0 flex-1 py-0.5 text-left"
                  onClick={() => ctx.open({ kind: "milestone", projectId: project.id, milestone: m })}>
                  <span className={`text-sm ${done ? "text-[var(--faint)] line-through" : "text-[var(--text)]"}`}>{m.title}</span>
                  {m.dueDate && !done && (
                    <span className="ml-2 text-xs" style={{ color: m.dueDate < today ? "var(--warn)" : "var(--faint)" }}>
                      {fmtShort(m.dueDate)}
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 border-t border-[var(--border)]/70 pt-2.5">
        <TextButton onClick={() => ctx.open({ kind: "milestone", projectId: project.id })}>
          <Icon name="plus" size={13} /> Milestone
        </TextButton>
        <TextButton onClick={() => ctx.open({ kind: "task", projectId: project.id })}>
          <Icon name="plus" size={13} /> Task
        </TextButton>
        {tasks.length > 0 && (
          <button type="button" onClick={() => setShowTasks(!showTasks)} aria-expanded={showTasks}
            className="ml-auto px-1 py-1.5 text-sm font-medium text-[var(--dim)]">
            {open.length} open {open.length === 1 ? "task" : "tasks"} {showTasks ? "▴" : "▾"}
          </button>
        )}
      </div>
      {showTasks && (
        <div className="mt-1 divide-y divide-[var(--border)]/60">
          {tasks.length === 0
            ? <Empty>No tasks tied to this yet.</Empty>
            : [...open, ...tasks.filter((t) => t.status === "done")].map((t) => (
                <TaskRow key={t.id} ctx={ctx} task={t} showProject={false} />
              ))}
        </div>
      )}
    </article>
  );
}

function ProjectsView({ ctx }: { ctx: AppCtx }) {
  const { data } = ctx;
  const [showDone, setShowDone] = useState(false);
  const goals = data.projects.filter((p) => p.kind === "goal" && (showDone || p.status !== "done"));
  const projects = data.projects.filter((p) => p.kind === "project" && (showDone || p.status !== "done"));
  const doneCount = data.projects.filter((p) => p.status === "done").length;

  return (
    <div>
      <PageHead title="Goals & projects" lede="Goals are the direction; projects are the work. Milestones keep both honest.">
        <div className="flex gap-2">
          <button type="button" onClick={() => ctx.open({ kind: "project", projectKind: "goal" })}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--text)]">
            <Icon name="plus" size={15} /> Goal
          </button>
          <AddButton label="Project" onClick={() => ctx.open({ kind: "project", projectKind: "project" })} />
        </div>
      </PageHead>

      {data.projects.length === 0 && (
        <Empty>Nothing here yet. Name one direction you care about, then give it a first milestone small enough to reach this month.</Empty>
      )}

      {goals.length > 0 && (
        <section aria-label="Goals" className="mb-10">
          <SectionHead title="Goals" aside="the direction" />
          <div className="grid items-start gap-3 lg:grid-cols-2">
            {goals.map((p) => <ProjectCard key={p.id} ctx={ctx} project={p} />)}
          </div>
        </section>
      )}
      {projects.length > 0 && (
        <section aria-label="Projects">
          <SectionHead title="Projects" aside="the work" />
          <div className="grid items-start gap-3 lg:grid-cols-2">
            {projects.map((p) => <ProjectCard key={p.id} ctx={ctx} project={p} />)}
          </div>
        </section>
      )}
      {doneCount > 0 && (
        <button type="button" onClick={() => setShowDone(!showDone)} aria-expanded={showDone}
          className="mt-8 px-1 py-2 text-sm font-medium text-[var(--dim)]">
          {showDone ? "Hide" : "Show"} {doneCount} finished {doneCount === 1 ? "one" : "ones"}
        </button>
      )}
    </div>
  );
}

// --- Habits ----------------------------------------------------------------------

function HabitsView({ ctx }: { ctx: AppCtx }) {
  const { data, today } = ctx;
  const [showResting, setShowResting] = useState(false);
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const habits = data.habits.filter((h) => showResting || !h.archived);
  const resting = data.habits.filter((h) => h.archived).length;

  return (
    <div>
      <PageHead title="Habits" lede="Rhythm, not perfection. Tap any day to mark it — history stays exactly as it happened.">
        <AddButton label="New habit" onClick={() => ctx.open({ kind: "habit" })} />
      </PageHead>

      {habits.length === 0 && <Empty>No habits yet. Pick one small enough that a bad day can't break it.</Empty>}

      <div className="space-y-3">
        {habits.map((h) => {
          const category = data.categories.find((c) => c.id === h.categoryId);
          const weekCount = days.filter((d) => habitDoneOn(data, h.id, d)).length;
          const streak = habitStreak(data, h.id, today);
          const month = Array.from({ length: 28 }, (_, i) => addDays(today, i - 27));
          const monthCount = month.filter((d) => habitDoneOn(data, h.id, d)).length;
          const expected = Math.round((h.targetPerWeek / 7) * 28);
          return (
            <article key={h.id} className="rounded-[18px] border border-[var(--border)] bg-[var(--surface)] p-5"
              style={h.archived ? { opacity: 0.65 } : undefined}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="flex items-center gap-2 font-serif text-xl font-medium text-[var(--text)]">
                    <CatDot category={category} /> {h.name}
                    {h.archived && <span className="font-sans text-xs font-normal text-[var(--faint)]">resting</span>}
                  </h3>
                  {h.description && <p className="mt-0.5 text-sm text-[var(--dim)]">{h.description}</p>}
                </div>
                <button type="button" aria-label={`Edit habit “${h.name}”`}
                  onClick={() => ctx.open({ kind: "habit", habit: h })}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--faint)]">
                  <Icon name="pencil" size={16} />
                </button>
              </div>

              <div className="mt-4 grid grid-cols-7 gap-1" role="group" aria-label={`${h.name}, last seven days`}>
                {days.map((d) => {
                  const done = habitDoneOn(data, h.id, d);
                  const isToday = d === today;
                  return (
                    <div key={d} className="flex flex-col items-center gap-1.5">
                      <span className={`text-[11px] font-semibold tracking-wide uppercase ${isToday ? "text-[var(--text)]" : "text-[var(--faint)]"}`}>
                        {fmt(d, { weekday: "narrow" })}
                      </span>
                      <button
                        type="button" aria-pressed={done}
                        aria-label={`${h.name} on ${fmtDay(d)}${isToday ? " (today)" : ""}: ${done ? "done, tap to unmark" : "not done, tap to mark"}`}
                        onClick={() => ctx.act(() => api.setHabitDay({ habitId: h.id, date: d, done: !done }))}
                        className="grid h-10 w-10 place-items-center rounded-full border-[1.5px] text-sm transition-colors sm:h-11 sm:w-11"
                        style={{
                          borderColor: done ? "var(--accent)" : isToday ? "var(--dim)" : "var(--border)",
                          background: done ? "var(--accent)" : "transparent",
                          color: done ? "var(--on-accent)" : "var(--faint)",
                          fontWeight: isToday ? 700 : 400,
                        }}
                      >
                        {done ? <Icon name="check" size={16} /> : new Date(`${d}T12:00:00`).getDate()}
                      </button>
                    </div>
                  );
                })}
              </div>

              <p className="mt-3.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--dim)]">
                <span><strong className="font-semibold text-[var(--text)]">{weekCount} of {h.targetPerWeek}</strong> this week</span>
                {streak > 0 && <span>{streak} {streak === 1 ? "day" : "days"} running</span>}
                <span>{monthCount} of about {expected} in the last four weeks</span>
              </p>
              <div className="mt-3 flex gap-[3px]" aria-hidden="true">
                {month.map((d) => (
                  <span key={d} className="h-4 flex-1 rounded-[3px]"
                    style={{
                      background: habitDoneOn(data, h.id, d)
                        ? (category ? `var(--cat-${category.color})` : "var(--accent)")
                        : "var(--surface-2)",
                    }} />
                ))}
              </div>
            </article>
          );
        })}
      </div>
      {resting > 0 && (
        <button type="button" onClick={() => setShowResting(!showResting)} aria-expanded={showResting}
          className="mt-6 px-1 py-2 text-sm font-medium text-[var(--dim)]">
          {showResting ? "Hide" : "Show"} {resting} resting {resting === 1 ? "habit" : "habits"}
        </button>
      )}
    </div>
  );
}

// --- Calendar ---------------------------------------------------------------------

function CalendarView({ ctx }: { ctx: AppCtx }) {
  const { data, today } = ctx;
  const [selected, setSelected] = useState(today);
  const [cursor, setCursor] = useState(() => today.slice(0, 7)); // YYYY-MM

  const [year = 2026, month = 1] = cursor.split("-").map(Number);
  const first = `${cursor}-01`;
  const startOffset = new Date(`${first}T12:00:00`).getDay(); // Sunday = 0
  const gridStart = addDays(first, -startOffset);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const moveMonth = (n: number) => {
    const d = new Date(year, month - 1 + n, 1);
    setCursor(localISO(d).slice(0, 7));
  };

  const dayEvents = data.events.filter((e) => e.date === selected)
    .sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));
  const dayTasks = data.tasks.filter((t) => t.dueDate === selected && t.status === "open");
  const dayReminders = data.reminders.filter((r) => r.date === selected && !r.done);
  const dayMilestones = data.milestones.filter((m) => m.dueDate === selected && !m.completedAt);
  const upcomingReminders = data.reminders.filter((r) => !r.done && r.date > today)
    .sort((a, b) => a.date.localeCompare(b.date));

  const marksFor = (d: string) => {
    const marks: string[] = [];
    data.events.filter((e) => e.date === d).slice(0, 2).forEach((e) => {
      const c = data.categories.find((x) => x.id === e.categoryId);
      marks.push(c ? `var(--cat-${c.color})` : "var(--cat-navy)");
    });
    if (data.tasks.some((t) => t.dueDate === d && t.status === "open")) marks.push("var(--cat-brown)");
    return marks.slice(0, 3);
  };

  return (
    <div>
      <PageHead title="Calendar" lede="Appointments, deadlines, and reminders on one page.">
        <AddButton label="New event" onClick={() => ctx.open({ kind: "event", date: selected })} />
      </PageHead>

      <div className="grid items-start gap-8 lg:grid-cols-2">
        <section aria-label="Month" className="rounded-[18px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-serif text-2xl font-medium text-[var(--text)]">
              {fmt(first, { month: "long", year: "numeric" })}
            </h2>
            <div className="flex items-center gap-1">
              <button type="button" aria-label="Previous month" onClick={() => moveMonth(-1)}
                className="grid h-9 w-9 place-items-center rounded-full text-[var(--dim)]">
                <Icon name="left" size={17} />
              </button>
              <button type="button"
                onClick={() => { setCursor(today.slice(0, 7)); setSelected(today); }}
                className="rounded-full px-3 py-1.5 text-sm font-semibold text-[var(--accent)]">
                Today
              </button>
              <button type="button" aria-label="Next month" onClick={() => moveMonth(1)}
                className="grid h-9 w-9 place-items-center rounded-full text-[var(--dim)]">
                <Icon name="right" size={17} />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-7 text-center">
            {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => (
              <span key={d} className="py-1.5 text-[11px] font-semibold tracking-[0.1em] text-[var(--faint)] uppercase">{d}</span>
            ))}
            {cells.map((d) => {
              const inMonth = d.slice(0, 7) === cursor;
              const isToday = d === today;
              const isSelected = d === selected;
              const marks = marksFor(d);
              return (
                <button
                  key={d} type="button" onClick={() => setSelected(d)}
                  aria-label={`${fmt(d, { weekday: "long", month: "long", day: "numeric" })}${isToday ? ", today" : ""}${marks.length ? ", has entries" : ""}`}
                  aria-pressed={isSelected}
                  className="flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-[12px] py-1"
                  style={isSelected ? { background: "var(--surface-2)" } : undefined}
                >
                  <span
                    className="grid h-8 w-8 place-items-center rounded-full text-sm"
                    style={{
                      background: isToday ? "var(--accent)" : "transparent",
                      color: isToday ? "var(--on-accent)" : inMonth ? "var(--text)" : "var(--faint)",
                      fontWeight: isToday || isSelected ? 700 : 400,
                    }}
                  >
                    {new Date(`${d}T12:00:00`).getDate()}
                  </span>
                  <span className="flex h-[5px] gap-[3px]" aria-hidden="true">
                    {marks.map((m, i) => (
                      <span key={i} className="h-[5px] w-[5px] rounded-full" style={{ background: m }} />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <div className="space-y-8">
          <section aria-label={`Agenda for ${fmtDay(selected)}`}>
            <SectionHead
              title={selected === today ? "Today" : fmt(selected, { weekday: "long" })}
              aside={fmt(selected, { month: "long", day: "numeric" })}
            >
              <div className="flex gap-2">
                <TextButton onClick={() => ctx.open({ kind: "reminder", date: selected })}>Reminder</TextButton>
                <TextButton onClick={() => ctx.open({ kind: "event", date: selected })}>
                  <Icon name="plus" size={13} /> Event
                </TextButton>
              </div>
            </SectionHead>
            {dayEvents.length === 0 && dayTasks.length === 0 && dayReminders.length === 0 && dayMilestones.length === 0 && (
              <Empty>Nothing on this day. It could stay that way.</Empty>
            )}
            <ul className="space-y-1">
              {dayEvents.map((e) => (
                <li key={e.id}>
                  <button type="button" className="flex w-full items-baseline gap-3.5 rounded-[12px] px-2 py-2 text-left hover:bg-[var(--surface)]"
                    onClick={() => ctx.open({ kind: "event", event: e })}>
                    <span className="w-[86px] shrink-0 text-sm font-semibold text-[var(--dim)]">
                      {e.startTime ? fmtTime(e.startTime) : "All day"}
                      {e.endTime && <span className="block text-xs font-normal text-[var(--faint)]">to {fmtTime(e.endTime)}</span>}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-base font-medium text-[var(--text)]">
                        <CatDot category={data.categories.find((c) => c.id === e.categoryId)} />
                        {e.title}
                      </span>
                      {(e.location || e.notes) && (
                        <span className="mt-0.5 block text-sm text-[var(--dim)]">
                          {[e.location, e.notes].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {dayMilestones.map((m) => (
              <button key={m.id} type="button" onClick={() => ctx.go("projects")}
                className="flex w-full items-center gap-2.5 px-2 py-2 text-left text-sm text-[var(--dim)]">
                <span style={{ color: "var(--cat-brown)" }}><Icon name="north" size={14} filled /></span>
                Milestone: <span className="font-medium text-[var(--text)]">{m.title}</span>
                <span className="truncate text-xs">{data.projects.find((p) => p.id === m.projectId)?.title}</span>
              </button>
            ))}
            {dayReminders.map((r) => (
              <div key={r.id} className="flex items-center gap-2.5 px-2 py-1 text-sm text-[var(--dim)]">
                <span style={{ color: "var(--cat-brown)" }}><Icon name="bell" size={15} /></span>
                <button type="button" className="min-w-0 flex-1 truncate py-1.5 text-left"
                  onClick={() => ctx.open({ kind: "reminder", reminder: r })}>
                  {r.title}{r.time ? ` · ${fmtTime(r.time)}` : ""}
                </button>
                <button type="button" className="px-2 py-1.5 font-medium text-[var(--accent)]"
                  aria-label={`Mark reminder “${r.title}” handled`}
                  onClick={() => ctx.act(() => api.setReminderDone({ id: r.id, done: true }))}>
                  Done
                </button>
              </div>
            ))}
            {dayTasks.length > 0 && (
              <div className="mt-3">
                <p className="mb-1 px-2 text-xs font-semibold tracking-[0.08em] text-[var(--faint)] uppercase">Due this day</p>
                <div className="divide-y divide-[var(--border)]/60">
                  {dayTasks.map((t) => <TaskRow key={t.id} ctx={ctx} task={t} />)}
                </div>
              </div>
            )}
          </section>

          <section aria-label="Upcoming reminders">
            <SectionHead title="Reminders ahead">
              <TextButton onClick={() => ctx.open({ kind: "reminder" })}>
                <Icon name="plus" size={13} /> Reminder
              </TextButton>
            </SectionHead>
            {upcomingReminders.length === 0
              ? <Empty>No reminders waiting. Northstar keeps them here and on Home; it can't buzz your phone yet.</Empty>
              : <ul className="divide-y divide-[var(--border)]/60">
                  {upcomingReminders.map((r) => (
                    <li key={r.id} className="flex items-center gap-3 py-1">
                      <span className="w-[86px] shrink-0 text-xs font-semibold tracking-wide text-[var(--dim)] uppercase">
                        {relativeDay(r.date, today)}
                      </span>
                      <button type="button" className="min-w-0 flex-1 truncate py-2 text-left text-base text-[var(--text)]"
                        onClick={() => ctx.open({ kind: "reminder", reminder: r })}>
                        {r.title}{r.time ? <span className="text-sm text-[var(--dim)]"> · {fmtTime(r.time)}</span> : null}
                      </button>
                      <button type="button" className="px-2 py-1.5 text-sm font-medium text-[var(--accent)]"
                        aria-label={`Mark reminder “${r.title}” handled`}
                        onClick={() => ctx.act(() => api.setReminderDone({ id: r.id, done: true }))}>
                        Done
                      </button>
                    </li>
                  ))}
                </ul>}
          </section>
        </div>
      </div>
    </div>
  );
}

// --- Journal & insights --------------------------------------------------------------

function Insights({ ctx }: { ctx: AppCtx }) {
  const { data, today } = ctx;
  // Six trailing weeks of finished tasks, oldest first.
  const weeks = Array.from({ length: 6 }, (_, i) => {
    const end = addDays(today, -(5 - i) * 7);
    const start = addDays(end, -6);
    const count = data.tasks.filter((t) => {
      if (!t.completedAt) return false;
      const d = localISO(new Date(t.completedAt));
      return d >= start && d <= end;
    }).length;
    return { start, end, count };
  });
  const maxWeek = Math.max(1, ...weeks.map((w) => w.count));
  const habits = data.habits.filter((h) => !h.archived);
  const month = Array.from({ length: 28 }, (_, i) => addDays(today, i - 27));
  const moods = MOODS.map((m) => ({ mood: m, count: data.journal.filter((j) => j.mood === m).length }));
  const maxMood = Math.max(1, ...moods.map((m) => m.count));
  const activeProjects = data.projects.filter((p) => p.status === "active");

  if (data.tasks.length === 0 && habits.length === 0 && data.journal.length === 0) {
    return <Empty>Insights grow out of your own history. Finish a few tasks and keep a habit or two, and this page will have something honest to say.</Empty>;
  }

  return (
    <div className="grid gap-x-10 gap-y-9 lg:grid-cols-2">
      <section aria-label="Tasks finished by week">
        <SectionHead title="Finished, week by week" />
        <div className="flex h-32 items-end gap-2.5" role="img"
          aria-label={`Tasks finished in the last six weeks: ${weeks.map((w) => w.count).join(", ")}`}>
          {weeks.map((w, i) => (
            <div key={w.start} className="flex flex-1 flex-col items-center gap-1.5">
              <span className="text-xs font-semibold text-[var(--dim)]">{w.count || ""}</span>
              <div className="w-full rounded-t-[6px]"
                style={{
                  height: `${Math.max(4, (w.count / maxWeek) * 84)}px`,
                  background: i === weeks.length - 1 ? "var(--accent)" : "var(--cat-sage)",
                  opacity: i === weeks.length - 1 ? 1 : 0.55,
                }} />
              <span className="text-[11px] text-[var(--faint)]">{fmtShort(w.start)}</span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">The last bar is this week so far.</p>
      </section>

      {habits.length > 0 && (
        <section aria-label="Habit rhythm">
          <SectionHead title="Habit rhythm" aside="last four weeks" />
          <div className="space-y-3.5">
            {habits.map((h) => {
              const count = month.filter((d) => habitDoneOn(data, h.id, d)).length;
              const expected = Math.round((h.targetPerWeek / 7) * 28);
              const pct = expected === 0 ? 0 : Math.min(100, Math.round((count / expected) * 100));
              const category = data.categories.find((c) => c.id === h.categoryId);
              return (
                <div key={h.id}>
                  <p className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-2 text-[var(--text)]">
                      <CatDot category={category} /> <span className="truncate">{h.name}</span>
                    </span>
                    <span className="shrink-0 text-xs text-[var(--dim)]">{count} of about {expected} · {pct}%</span>
                  </p>
                  <ProgressLine done={pct} total={100}
                    color={category ? `var(--cat-${category.color})` : undefined} />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {activeProjects.length > 0 && (
        <section aria-label="Where the work stands">
          <SectionHead title="Where the work stands" />
          <div className="space-y-3.5">
            {activeProjects.map((p) => {
              const miles = data.milestones.filter((m) => m.projectId === p.id);
              const reached = miles.filter((m) => m.completedAt).length;
              const next = miles.find((m) => !m.completedAt);
              const category = data.categories.find((c) => c.id === p.categoryId);
              return (
                <button key={p.id} type="button" className="block w-full text-left" onClick={() => ctx.go("projects")}>
                  <p className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate font-medium text-[var(--text)]">{p.title}</span>
                    <span className="shrink-0 text-xs text-[var(--dim)]">
                      {miles.length ? `${reached}/${miles.length} milestones` : "no milestones"}
                    </span>
                  </p>
                  <ProgressLine done={reached} total={miles.length}
                    color={category ? `var(--cat-${category.color})` : undefined} />
                  {next && <p className="mt-1 truncate text-xs text-[var(--faint)]">Next: {next.title}{next.dueDate ? ` · ${fmtShort(next.dueDate)}` : ""}</p>}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {data.journal.length > 0 && (
        <section aria-label="The journal in brief">
          <SectionHead title="The journal in brief" />
          <p className="font-serif text-base leading-relaxed text-[var(--dim)]">
            {data.journal.length} {data.journal.length === 1 ? "entry" : "entries"} kept
            {data.journal.some((j) => j.date === today) ? ", including one today" : ""}. The weather inside,
            across all of them:
          </p>
          <div className="mt-3 space-y-2">
            {moods.filter((m) => m.count > 0).map(({ mood, count }) => (
              <div key={mood} className="flex items-center gap-3 text-sm">
                <span className="w-16 shrink-0 text-[var(--dim)] capitalize">{mood}</span>
                <div className="h-3.5 flex-1 overflow-hidden rounded-full bg-[var(--surface-2)]">
                  <div className="h-full rounded-full"
                    style={{
                      width: `${(count / maxMood) * 100}%`,
                      background: { low: "var(--cat-navy)", quiet: "var(--cat-gray)", steady: "var(--cat-forest)", bright: "var(--cat-brown)" }[mood],
                    }} />
                </div>
                <span className="w-6 shrink-0 text-xs text-[var(--dim)]">{count}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function JournalView({ ctx }: { ctx: AppCtx }) {
  const { data, today } = ctx;
  const [tab, setTab] = useState<"journal" | "insights">("journal");
  const entries = [...data.journal].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const wroteToday = entries.some((j) => j.date === today);

  return (
    <div>
      <PageHead title="Journal & insights" lede="What happened, in your own words — and what the history quietly adds up to.">
        <AddButton label={wroteToday ? "Another entry" : "Write today"} onClick={() => ctx.open({ kind: "journal" })} />
      </PageHead>

      <div className="mb-7 flex gap-1.5" role="group" aria-label="Journal or insights">
        <Chip active={tab === "journal"} onClick={() => setTab("journal")}>Journal</Chip>
        <Chip active={tab === "insights"} onClick={() => setTab("insights")}>Insights</Chip>
      </div>

      {tab === "insights" ? <Insights ctx={ctx} /> : (
        entries.length === 0
          ? <Empty>No entries yet. A sentence about today is a perfectly good first one.</Empty>
          : <div className="mx-auto max-w-2xl space-y-9">
              {entries.map((j) => (
                <article key={j.id}>
                  <div className="flex items-baseline justify-between gap-3 border-b border-[var(--border)] pb-2">
                    <p className="text-xs font-semibold tracking-[0.12em] text-[var(--dim)] uppercase">
                      {fmt(j.date, { weekday: "long", month: "long", day: "numeric" })}
                      {j.mood && <span className="ml-2 font-normal tracking-normal text-[var(--faint)] normal-case">· {j.mood}</span>}
                    </p>
                    <button type="button" aria-label={`Edit journal entry from ${fmtDay(j.date)}`}
                      onClick={() => ctx.open({ kind: "journal", entry: j })}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--faint)]">
                      <Icon name="pencil" size={15} />
                    </button>
                  </div>
                  {j.title && (
                    <h3 className="mt-3 font-serif text-2xl leading-snug font-medium text-[var(--text)]">{j.title}</h3>
                  )}
                  {j.body.split(/\n\s*\n/).map((para, i) => (
                    <p key={i} className="mt-2.5 font-serif text-lg leading-[1.65] whitespace-pre-wrap text-[var(--text)]">{para}</p>
                  ))}
                </article>
              ))}
            </div>
      )}
    </div>
  );
}

// --- Settings & about ---------------------------------------------------------------

function SettingsView({ ctx }: { ctx: AppCtx }) {
  const { data } = ctx;
  const queryClient = useQueryClient();
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => { currentUserEmail().then(setEmail); }, []);
  const [name, setName] = useState(data.preferences.name);
  const [confirmClear, setConfirmClear] = useState(false);
  const theme = data.preferences.theme;

  return (
    <div className="max-w-2xl">
      <PageHead title="Settings" lede="The small dials, plus an honest account of how Northstar is built." />

      <section aria-label="You" className="mb-9">
        <SectionHead title="You" />
        <form
          className="flex items-end gap-2.5"
          onSubmit={(e) => { e.preventDefault(); ctx.act(() => api.setPreferences({ name, theme })); }}
        >
          <div className="min-w-0 flex-1">
            <label className={labelCls} htmlFor="pref-name">Name in the greeting</label>
            <input id="pref-name" className={inputCls} value={name}
              onChange={(e) => setName(e.target.value)} placeholder="Leave blank for no name" />
          </div>
          <button type="submit" className="shrink-0 rounded-[10px] bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--on-accent)]">
            Save
          </button>
        </form>
        <div className="mt-5">
          <span className={labelCls}>Theme</span>
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Theme">
            {(["system", "light", "dark"] as const).map((t) => (
              <button key={t} type="button" aria-pressed={theme === t}
                onClick={() => ctx.act(() => api.setPreferences({ name, theme: t }))}
                className="rounded-[10px] border px-3 py-2.5 text-sm font-semibold capitalize"
                style={theme === t
                  ? { background: "var(--accent)", color: "var(--on-accent)", borderColor: "var(--accent)" }
                  : { color: "var(--dim)", borderColor: "var(--border)", background: "var(--surface)" }}>
                {t === "system" ? "Follow device" : t}
              </button>
            ))}
          </div>
        </div>
      </section>


      <section aria-label="Account and storage" className="mb-9">
        <SectionHead title="Account & storage" />
        {!supabaseConfigured ? (
          <p className="text-sm leading-relaxed text-[var(--dim)]">
            Running in <strong className="text-[var(--text)]">local mode</strong>: everything is stored
            in this browser's local storage. Add your Supabase keys (see the README) to turn on
            accounts and sync.
          </p>
        ) : email && getMode() === "cloud" ? (
          <>
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              Signed in as <strong className="text-[var(--text)]">{email}</strong>. Your data syncs
              through your Supabase database, protected by row-level security.
            </p>
            <button type="button"
              onClick={async () => { await supabase?.auth.signOut(); queryClient.invalidateQueries({ queryKey: ["northstar"] }); }}
              className="mt-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--text)]">
              Sign out
            </button>
          </>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              You're in the <strong className="text-[var(--text)]">local demo</strong> — data lives in
              this browser only and doesn't sync. Sign in to use your Supabase database instead;
              the local demo stays here untouched.
            </p>
            <button type="button"
              onClick={() => { setMode("cloud"); window.location.reload(); }}
              className="mt-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--text)]">
              Sign in for sync
            </button>
          </>
        )}
      </section>

      <section aria-label="Categories" className="mb-9">
        <SectionHead title="Categories" aside="they color everything">
          <TextButton onClick={() => ctx.open({ kind: "category" })}>
            <Icon name="plus" size={13} /> Category
          </TextButton>
        </SectionHead>
        {data.categories.length === 0
          ? <Empty>No categories yet.</Empty>
          : <div className="flex flex-wrap gap-1.5">
              {data.categories.map((c) => (
                <button key={c.id} type="button" onClick={() => ctx.open({ kind: "category", category: c })}
                  aria-label={`Edit category ${c.name}`}
                  className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-medium text-[var(--text)]">
                  <CatDot category={c} size={9} /> {c.name}
                </button>
              ))}
            </div>}
      </section>

      <section aria-label="Demonstration data" className="mb-10">
        <SectionHead title="Demonstration data" />
        {data.demoActive ? (
          <>
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              The sample life is still here — kitchen paint, half marathon and all. Clearing it removes
              exactly the demonstration rows. Anything you've made yourself stays.
            </p>
            {confirmClear ? (
              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-[12px] bg-[var(--surface-2)] px-3.5 py-3">
                <p className="min-w-0 flex-1 text-sm text-[var(--text)]">Clear the sample life and start with a clean page?</p>
                <button type="button" onClick={() => setConfirmClear(false)} className="px-2 py-1.5 text-sm font-medium text-[var(--dim)]">Not yet</button>
                <button type="button" className="px-2 py-1.5 text-sm font-semibold" style={{ color: "var(--warn)" }}
                  onClick={() => { setConfirmClear(false); ctx.act(() => api.clearDemoData({})); }}>
                  Clear it
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setConfirmClear(true)}
                className="mt-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--text)]">
                Start fresh — clear the sample life
              </button>
            )}
          </>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              This is all yours now. If you ever want the sample life back to poke at, it can return
              alongside your own data without touching it.
            </p>
            <button type="button" onClick={() => ctx.act(() => api.restoreDemoData({}))}
              className="mt-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--text)]">
              Bring back the demonstration data
            </button>
          </>
        )}
      </section>

      <section aria-label="About this build">
        <SectionHead title="About this build" />
        <div className="space-y-5 text-sm leading-relaxed text-[var(--dim)]">
          <p>
            The brief asked for the architecture up front, so here it is plainly.
          </p>
          <div>
            <h3 className="mb-1 font-serif text-lg font-medium text-[var(--text)]">Architecture</h3>
            <p>
              React, TypeScript, Vite, and Tailwind CSS on the client, packaged as an installable
              Progressive Web App. Data lives in one of two places: your own Supabase project
              (PostgreSQL plus email/password auth) when you're signed in, or this browser's local
              storage in demo mode. The model follows the brief — categories color everything;
              projects and goals gather milestones, tasks, and events; habits keep one completion
              row per day; finished tasks keep their completion time. History is never overwritten,
              which is what makes Insights honest. Every table carries row-level security policies
              so a signed-in user can only ever read or write their own rows, and no secret keys sit
              in client code — the Supabase anon key is public by design, and RLS does the guarding.
            </p>
          </div>
          <div>
            <h3 className="mb-1 font-serif text-lg font-medium text-[var(--text)]">File structure</h3>
            <ul className="space-y-1 font-mono text-[13px]">
              <li>src/App.tsx — navigation, six views, forms, sign-in</li>
              <li>src/lib/api.ts — the data layer (Supabase or local)</li>
              <li>src/lib/supabase.ts — client from environment variables</li>
              <li>src/lib/demo.ts — the labeled demonstration data</li>
              <li>src/theme.css — palette, type, light and dark</li>
              <li>supabase/schema.sql — tables, indexes, RLS policies</li>
            </ul>
          </div>
          <div>
            <h3 className="mb-1 font-serif text-lg font-medium text-[var(--text)]">What this milestone can't do yet</h3>
            <p>
              Push notifications aren't implemented — reminders wait for you on Home and Calendar
              rather than buzzing your phone. (They'd need a push subscription per device, VAPID
              keys, and a small server or Supabase Edge Function to send on schedule.) Offline, the
              installed app shell opens and local-demo data works; cloud data needs a connection to
              load and save. Recurring events, attachments, and journal search also didn't make the
              first cut.
            </p>
          </div>
          <div>
            <h3 className="mb-1 font-serif text-lg font-medium text-[var(--text)]">Costs</h3>
            <p>
              Supabase and hosts like Vercel or Netlify have free tiers that comfortably cover a
              single user. The only likely cost is an optional custom domain, roughly $10–15 a year.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}


// --- Sign-in (only when Supabase is configured) --------------------------------

function AuthScreen({ onLocal }: { onLocal: () => void }) {
  const [mode, setAuthMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true); setError(""); setNote("");
    const result = mode === "in"
      ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
      : await supabase.auth.signUp({ email: email.trim(), password });
    setBusy(false);
    if (result.error) { setError(result.error.message); return; }
    if (mode === "up" && !result.data.session) {
      setNote("Account created. Check your email to confirm, then sign in.");
      setAuthMode("in");
    }
    // On success the auth-state listener in App swaps this screen for the app.
  }

  return (
    <div data-theme="system" className="grid min-h-screen place-items-center bg-[var(--bg)] px-6 py-10">
      <div className="w-full max-w-sm">
        <p className="flex items-center gap-2 text-xs font-semibold tracking-[0.14em] text-[var(--dim)] uppercase">
          <span style={{ color: "var(--cat-brown)" }}><Icon name="north" size={15} filled /></span>
          Northstar
        </p>
        <h1 className="mt-3 font-serif text-3xl font-medium text-[var(--text)]">
          {mode === "in" ? "Welcome back." : "Begin with a clean page."}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          Sign in and your tasks, goals, habits, calendar, and journal sync
          through your own Supabase database — readable only by you.
        </p>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <label className={labelCls} htmlFor="auth-email">Email</label>
            <input id="auth-email" type="email" required autoComplete="email" className={inputCls}
              value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          </div>
          <div>
            <label className={labelCls} htmlFor="auth-password">Password</label>
            <input id="auth-password" type="password" required minLength={6}
              autoComplete={mode === "in" ? "current-password" : "new-password"} className={inputCls}
              value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least six characters" />
          </div>
          {error && <p role="alert" className="text-sm" style={{ color: "var(--warn)" }}>{error}</p>}
          {note && <p className="text-sm text-[var(--dim)]">{note}</p>}
          <button type="submit" disabled={busy}
            className="w-full rounded-[10px] bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-60">
            {busy ? "One moment…" : mode === "in" ? "Sign in" : "Create account"}
          </button>
        </form>
        <button type="button" className="mt-4 w-full py-2 text-sm font-medium text-[var(--accent)]"
          onClick={() => { setAuthMode(mode === "in" ? "up" : "in"); setError(""); setNote(""); }}>
          {mode === "in" ? "New here? Create an account" : "Already have an account? Sign in"}
        </button>
        <div className="mt-6 border-t border-[var(--border)] pt-5 text-center">
          <button type="button" onClick={onLocal}
            className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--text)]">
            Continue with local demo
          </button>
          <p className="mt-2.5 text-xs leading-relaxed text-[var(--faint)]">
            No account, no sync — demonstration data kept in this browser only.
          </p>
        </div>
      </div>
    </div>
  );
}

// --- Shell ---------------------------------------------------------------------------

const NAV: { view: View; label: string; short: string; icon: string }[] = [
  { view: "home", label: "Home", short: "Home", icon: "home" },
  { view: "tasks", label: "Tasks", short: "Tasks", icon: "tasks" },
  { view: "projects", label: "Goals & Projects", short: "Goals", icon: "compass" },
  { view: "habits", label: "Habits", short: "Habits", icon: "habits" },
  { view: "calendar", label: "Calendar", short: "Calendar", icon: "calendar" },
  { view: "journal", label: "Journal & Insights", short: "Journal", icon: "journal" },
];

export function App() {
  const queryClient = useQueryClient();
  const [signedIn, setSignedIn] = useState<boolean | null>(supabaseConfigured ? null : false);
  const [localChosen, setLocalChosen] = useState(getMode() === "local");
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setSignedIn(Boolean(data.session)));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setSignedIn(Boolean(session));
      queryClient.invalidateQueries({ queryKey: ["northstar"] });
    });
    return () => sub.subscription.unsubscribe();
  }, [queryClient]);
  const [view, setView] = useState<View>("home");
  const [sheet, setSheet] = useState<SheetState>(null);
  const [notice, setNotice] = useState("");
  const showAuth = supabaseConfigured && signedIn === false && !localChosen;
  const query = useQuery({
    queryKey: ["northstar"],
    queryFn: () => api.getState({}),
    enabled: !showAuth && signedIn !== null,
  });

  const mutation = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onError: (error) => setNotice(error instanceof Error ? error.message : "That didn't save. Try once more."),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["northstar"] }),
  });

  const data = query.data;
  const theme = data?.preferences.theme ?? "system";

  if (showAuth) {
    return <AuthScreen onLocal={() => { setMode("local"); setLocalChosen(true); }} />;
  }
  if (query.isPending) {
    return (
      <div data-theme={theme} className="grid min-h-screen place-items-center bg-[var(--bg)]">
        <p className="flex items-center gap-2.5 font-serif text-lg text-[var(--dim)] italic">
          <span style={{ color: "var(--cat-brown)" }}><Icon name="north" size={16} filled /></span>
          Finding north…
        </p>
      </div>
    );
  }
  if (query.error || !data) {
    return (
      <div data-theme={theme} className="grid min-h-screen place-items-center bg-[var(--bg)] px-6">
        <div className="text-center">
          <p className="font-serif text-xl text-[var(--text)]">Northstar couldn't load your data.</p>
          <p className="mt-2 text-sm text-[var(--dim)]">Nothing's lost — your data is still where you left it. Give it another try.</p>
          <button type="button" onClick={() => query.refetch()}
            className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)]">
            Try again
          </button>
        </div>
      </div>
    );
  }

  const today = localISO(new Date());
  const ctx: AppCtx = {
    data,
    today,
    act: (fn) => { setNotice(""); mutation.mutate(fn); },
    open: setSheet,
    go: (v) => { setView(v); window.scrollTo({ top: 0 }); },
  };
  const close = () => setSheet(null);
  const openToday = todaysPriorities(data, today).length;

  return (
    <div data-theme={theme} className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-[var(--border)] bg-[var(--surface)] px-4 py-6 lg:flex">
        <p className="flex items-center gap-2 px-3 text-xs font-semibold tracking-[0.14em] text-[var(--dim)] uppercase">
          <span style={{ color: "var(--cat-brown)" }}><Icon name="north" size={15} filled /></span>
          {fmt(today, { weekday: "short", month: "short", day: "numeric" })}
        </p>
        <nav aria-label="Northstar sections" className="mt-6 space-y-1">
          {NAV.map((item) => {
            const active = view === item.view;
            return (
              <button key={item.view} type="button" onClick={() => ctx.go(item.view)}
                aria-current={active ? "page" : undefined}
                className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left text-[15px]"
                style={active
                  ? { background: "var(--surface-2)", color: "var(--text)", fontWeight: 600 }
                  : { color: "var(--dim)" }}>
                <Icon name={item.icon} size={19} />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.view === "tasks" && openToday > 0 && (
                  <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-xs font-semibold text-[var(--dim)]"
                    style={active ? { background: "var(--surface)" } : undefined}>
                    {openToday}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="mt-auto border-t border-[var(--border)] pt-3">
          <button type="button" onClick={() => ctx.go("settings")}
            aria-current={view === "settings" ? "page" : undefined}
            className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left text-[15px]"
            style={view === "settings"
              ? { background: "var(--surface-2)", color: "var(--text)", fontWeight: 600 }
              : { color: "var(--dim)" }}>
            <Icon name="settings" size={19} /> Settings &amp; about
          </button>
        </div>
      </aside>

      <main className="mx-auto w-full max-w-4xl px-4 pt-4 pb-28 sm:px-6 lg:ml-60 lg:max-w-5xl lg:px-10 lg:pt-8 lg:pb-16">
        {view === "home" && <HomeView ctx={ctx} />}
        {view === "tasks" && <TasksView ctx={ctx} />}
        {view === "projects" && <ProjectsView ctx={ctx} />}
        {view === "habits" && <HabitsView ctx={ctx} />}
        {view === "calendar" && <CalendarView ctx={ctx} />}
        {view === "journal" && <JournalView ctx={ctx} />}
        {view === "settings" && <SettingsView ctx={ctx} />}
      </main>

      {/* Mobile bottom navigation */}
      <nav aria-label="Northstar sections"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/95 pb-safe backdrop-blur lg:hidden">
        <div className="grid grid-cols-6">
          {NAV.map((item) => {
            const active = view === item.view;
            return (
              <button key={item.view} type="button" onClick={() => ctx.go(item.view)}
                aria-label={item.label} aria-current={active ? "page" : undefined}
                className="relative flex flex-col items-center gap-0.5 px-1 pt-2.5 pb-2"
                style={{ color: active ? "var(--accent)" : "var(--faint)" }}>
                {active && <span aria-hidden="true" className="absolute top-0 h-[2.5px] w-8 rounded-full bg-[var(--accent)]" />}
                <Icon name={item.icon} size={21} />
                <span className="text-[10.5px] leading-none" style={{ fontWeight: active ? 700 : 500 }}>{item.short}</span>
                {item.view === "tasks" && openToday > 0 && (
                  <span aria-hidden="true"
                    className="absolute top-1.5 right-[calc(50%-20px)] grid h-[17px] min-w-[17px] place-items-center rounded-full px-1 text-[10px] font-bold"
                    style={{ background: "var(--cat-brown)", color: "#fff" }}>
                    {openToday}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {notice && (
        <div role="alert"
          className="fixed inset-x-4 bottom-24 z-50 mx-auto flex max-w-md items-center gap-3 rounded-[14px] px-4 py-3 shadow-lg lg:bottom-6"
          style={{ background: "var(--navy)", color: "#e9ebe4" }}>
          <p className="min-w-0 flex-1 text-sm">{notice}</p>
          <button type="button" onClick={() => setNotice("")} aria-label="Dismiss"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full">
            <Icon name="x" size={15} />
          </button>
        </div>
      )}

      {sheet?.kind === "task" && (
        <Sheet title={sheet.task ? "Edit task" : "New task"} onClose={close}>
          <TaskForm ctx={ctx} sheet={sheet} close={close} />
        </Sheet>
      )}
      {sheet?.kind === "project" && (
        <Sheet title={sheet.project ? `Edit ${sheet.project.kind}` : sheet.projectKind === "goal" ? "New goal" : "New project"} onClose={close}>
          <ProjectForm ctx={ctx} sheet={sheet} close={close} />
        </Sheet>
      )}
      {sheet?.kind === "milestone" && (
        <Sheet title={sheet.milestone ? "Edit milestone" : "New milestone"} onClose={close}>
          <MilestoneForm ctx={ctx} sheet={sheet} close={close} />
        </Sheet>
      )}
      {sheet?.kind === "habit" && (
        <Sheet title={sheet.habit ? "Edit habit" : "New habit"} onClose={close}>
          <HabitForm ctx={ctx} sheet={sheet} close={close} />
        </Sheet>
      )}
      {sheet?.kind === "event" && (
        <Sheet title={sheet.event ? "Edit event" : "New event"} onClose={close}>
          <EventForm ctx={ctx} sheet={sheet} close={close} />
        </Sheet>
      )}
      {sheet?.kind === "reminder" && (
        <Sheet title={sheet.reminder ? "Edit reminder" : "New reminder"} onClose={close}>
          <ReminderForm ctx={ctx} sheet={sheet} close={close} />
        </Sheet>
      )}
      {sheet?.kind === "journal" && (
        <Sheet title={sheet.entry ? "Edit entry" : "Journal entry"} onClose={close}>
          <JournalForm ctx={ctx} sheet={sheet} close={close} />
        </Sheet>
      )}
      {sheet?.kind === "category" && (
        <Sheet title={sheet.category ? "Edit category" : "New category"} onClose={close}>
          <CategoryForm ctx={ctx} sheet={sheet} close={close} />
        </Sheet>
      )}
    </div>
  );
}
