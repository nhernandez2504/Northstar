// Demonstration data: a plausible, clearly labeled sample life, dated
// relative to the day it is seeded so "today" is always populated. Every
// demo row carries isDemo, so clearing removes exactly those rows.

import {
  newId, type Category, type Habit, type NorthstarState, type Project, type Task,
} from "./types";

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function shift(base: string, days: number): string {
  const d = new Date(`${base}T12:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const instant = (base: string, days: number) => `${shift(base, days)}T17:00:00.000Z`;

export type DemoData = Pick<
  NorthstarState,
  "categories" | "projects" | "milestones" | "tasks" | "habits" |
  "habitCompletions" | "events" | "reminders" | "journal"
>;

export function buildDemoData(): DemoData {
  const t = todayLocal();
  const d = (n: number) => shift(t, n);

  const categories: Category[] = (
    [["Work", "navy"], ["Health", "forest"], ["Home", "brown"], ["Personal", "sage"], ["Money", "gray"]] as const
  ).map(([name, color]) => ({ id: newId(), name, color, isDemo: true }));
  const [work, health, home, personal, money] = categories.map((c) => c.id) as [string, string, string, string, string];

  const projects: Project[] = [
    { title: "Portfolio website", kind: "project", status: "active", categoryId: work, description: "A small, honest site that shows the work and makes it easy to get in touch.", targetDate: d(24) },
    { title: "Kitchen refresh", kind: "project", status: "active", categoryId: home, description: "Paint, hardware, and better light — a weekend at a time, no contractors.", targetDate: d(45) },
    { title: "Half marathon in the spring", kind: "goal", status: "active", categoryId: health, description: "Build from easy 5Ks to a comfortable long run, and actually enjoy the process.", targetDate: d(110) },
    { title: "Read twenty-four books this year", kind: "goal", status: "active", categoryId: personal, description: "Two a month, one for pleasure and one that stretches something.", targetDate: d(300) },
    { title: "Three months of expenses saved", kind: "goal", status: "paused", categoryId: money, description: "Paused while the kitchen comes first; pick it back up after.", targetDate: d(200) },
  ].map((p): Project => ({ ...p, kind: p.kind as Project["kind"], status: p.status as Project["status"], id: newId(), isDemo: true }));
  const [site, kitchen, race, books, savings] = projects.map((p) => p.id) as [string, string, string, string, string];

  const milestones = ([
    [site, "Pick six pieces of work", -12, true], [site, "Write the about page", -3, true],
    [site, "Design the home page", 6, false], [site, "Publish and share the link", 24, false],
    [kitchen, "Choose paint and hardware", -8, true], [kitchen, "Paint the cabinets", 13, false],
    [kitchen, "New light over the sink", 30, false], [kitchen, "Shelves up, everything back in place", 45, false],
    [race, "Run 5K without stopping", -20, true], [race, "First 10K long run", 18, false],
    [race, "Sixteen kilometres, easy pace", 60, false], [race, "Race day", 110, false],
    [books, "Six books finished", -5, true], [books, "Twelve books finished", 120, false],
    [books, "Twenty-four books finished", 300, false],
    [savings, "First month set aside", -40, true], [savings, "Second month set aside", 140, false],
    [savings, "Third month set aside", 200, false],
  ] as const).map(([projectId, title, due, done]) => ({
    id: newId(), projectId, title, dueDate: d(due),
    completedAt: done ? instant(t, due) : null, isDemo: true,
  }));

  const task = (title: string, due: number | null, extra: Partial<Task> = {}): Task => ({
    id: newId(), title, notes: "", status: "open", priority: "normal",
    dueDate: due === null ? null : d(due), focus: false, projectId: null,
    categoryId: null, completedAt: null, isDemo: true, ...extra,
  });
  const tasks: Task[] = [
    task("Draft the home page layout on paper", 0, { focus: true, priority: "high", projectId: site, categoryId: work, notes: "Paper first. Three rough versions, then pick one." }),
    task("Call the paint store about the cabinet color", 0, { focus: true, projectId: kitchen, categoryId: home }),
    task("Easy 5K before dinner", 0, { focus: true, projectId: race, categoryId: health }),
    task("Send the invoice for last week's work", 1, { priority: "high", categoryId: money }),
    task("Buy sandpaper, primer, and painter's tape", 2, { projectId: kitchen, categoryId: home }),
    task("Book the dentist", 3, { categoryId: health }),
    task("Choose typefaces for the site", 4, { projectId: site, categoryId: work }),
    task("Return library books", 5, { categoryId: personal }),
    task("Long run — eight kilometres", 6, { projectId: race, categoryId: health }),
    task("Photograph three pieces of work", 9, { projectId: site, categoryId: work, notes: "Morning light by the big window." }),
    task("Renew the car registration", 11, { priority: "high", categoryId: money }),
    task("Pick the next two books", 14, { projectId: books, categoryId: personal }),
    task("Plan a weekend trip somewhere quiet", null, { categoryId: personal }),
    task("Sort the hall closet", null, { priority: "low", categoryId: home }),
    task("Ask about the community garden waitlist", null, { priority: "low", categoryId: personal }),
    ...([
      ["Finish the about page draft", -3, site, work], ["Order running shoes", -4, race, health],
      ["Weekly review", -2, null, personal], ["Pay the electric bill", -1, null, money],
      ["Groceries for the week", -1, null, home], ["Test paint swatches on the cabinet door", -6, kitchen, home],
      ["Back up photos", -8, null, personal], ["Pick six pieces of work", -12, site, work],
      ["Interval run at the track", -9, race, health], ["Clean out the inbox", -10, null, work],
      ["Fix the loose shelf bracket", -15, kitchen, home], ["Finish the novel", -5, books, personal],
      ["Schedule the car inspection", -17, null, money], ["Write thank-you notes", -19, null, personal],
      ["First 5K without stopping", -20, race, health], ["Reconcile last month's spending", -24, null, money],
      ["Donate the bag of clothes", -26, null, home],
    ] as const).map(([title, when, projectId, categoryId]) =>
      task(title, when, { status: "done", completedAt: instant(t, when), projectId, categoryId })),
  ];

  const habits: Habit[] = [
    { name: "Morning walk", description: "Twenty minutes before the phone comes out.", targetPerWeek: 6, categoryId: health },
    { name: "Read before bed", description: "Twenty minutes, paper book.", targetPerWeek: 7, categoryId: personal },
    { name: "Strength training", description: "The short routine counts.", targetPerWeek: 3, categoryId: health },
    { name: "Plan tomorrow", description: "Three priorities, written down tonight.", targetPerWeek: 5, categoryId: work },
    { name: "No phone after ten", description: "It charges in the kitchen.", targetPerWeek: 5, categoryId: personal },
  ].map((h) => ({ ...h, id: newId(), archived: false, isDemo: true }));

  const patterns = [
    "1110111111011111101111110111", "1111110111111110111111111111",
    "1010001010001010001010001010", "1111011110111101111011110111",
    "1101110110111011110110111110",
  ];
  const habitCompletions: DemoData["habitCompletions"] = [];
  habits.forEach((h, i) => {
    [...(patterns[i] ?? "")].forEach((mark, j) => {
      if (mark === "1") habitCompletions.push({ id: newId(), habitId: h.id, date: d(j - 28), isDemo: true });
    });
  });
  if (habits[0]) habitCompletions.push({ id: newId(), habitId: habits[0].id, date: d(0), isDemo: true });
  if (habits[3]) habitCompletions.push({ id: newId(), habitId: habits[3].id, date: d(0), isDemo: true });

  const ev = (title: string, date: number, extra: Partial<DemoData["events"][number]> = {}) => ({
    id: newId(), title, notes: "", date: d(date), startTime: null, endTime: null,
    location: "", categoryId: null, projectId: null, isDemo: true, ...extra,
  });
  const events = [
    ev("Focus block — home page design", 0, { startTime: "10:00", endTime: "12:00", categoryId: work, projectId: site }),
    ev("Run with Sam", 0, { startTime: "17:30", location: "River trail, north gate", categoryId: health, projectId: race }),
    ev("Dentist", 2, { startTime: "09:00", location: "Oak Street Dental", categoryId: health }),
    ev("Dinner with friends", 3, { startTime: "19:00", location: "Mara's place", notes: "Bring the salad and the good bread.", categoryId: personal }),
    ev("Client review call", 5, { startTime: "14:00", endTime: "15:00", categoryId: work }),
    ev("Paint the cabinets — day one", 8, { startTime: "09:00", categoryId: home, projectId: kitchen }),
    ev("Book club", 10, { startTime: "18:30", location: "Library, second floor", categoryId: personal, projectId: books }),
    ev("Farmers market", 12, { startTime: "08:30", categoryId: home }),
    ev("Long run, then pancakes", -2, { startTime: "07:30", categoryId: health, projectId: race }),
    ev("Weekly review", 7, { startTime: "16:00", categoryId: personal }),
  ];

  const reminders = [
    { id: newId(), title: "Take the chicken out of the freezer", date: d(0), time: "16:00", taskId: null, done: false, isDemo: true },
    { id: newId(), title: "Water the plants before the weekend", date: d(2), time: "08:00", taskId: null, done: false, isDemo: true },
    { id: newId(), title: "Registration renewal closes soon", date: d(9), time: null, taskId: null, done: false, isDemo: true },
  ];

  const journal: DemoData["journal"] = [
    { id: newId(), date: d(-1), title: "A quieter kind of progress", mood: "steady", isDemo: true,
      body: "Nothing dramatic today, and that feels like the point. The walk happened, the page got a little better, dinner was simple. I keep waiting for a big breakthrough when most of a good life seems to be this — small things, done on purpose, most days.\n\nTomorrow I want to protect the morning. Paper and pencil before any screen." },
    { id: newId(), date: d(-4), title: "", mood: "bright", isDemo: true,
      body: "The run felt easy for the first time. Not fast, just easy, like my body finally believes this is something we do now. Came home and the kitchen light was doing that late-afternoon thing. I stood there longer than made sense." },
    { id: newId(), date: d(-9), title: "Too many open loops", mood: "low", isDemo: true,
      body: "Everything feels half-started. The site, the kitchen, the closet I keep walking past. Writing it all down helped more than I expected — the list is long, but it's finite, and finite I can work with.\n\nOne project gets the mornings this week. The rest can wait their turn." },
    { id: newId(), date: d(-16), title: "Notes from the weekly review", mood: "quiet", isDemo: true,
      body: "Reading before bed is the habit that's quietly carrying the others. When the phone stays in the kitchen, I sleep earlier, and the morning walk stops being a negotiation.\n\nKeep: planning tomorrow the night before. Drop: checking email before breakfast." },
  ];

  return { categories, projects, milestones, tasks, habits, habitCompletions, events, reminders, journal };
}
