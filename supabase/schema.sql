-- Northstar — Supabase schema.
-- Run this once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
--
-- Every table belongs to one user (user_id -> auth.users) and has row-level
-- security enabled with policies that restrict each row to its owner. That
-- is what makes it safe to ship the public anon key in client code: without
-- a signed-in session matching user_id, Postgres returns nothing.
--
-- Entities are related, not siloed: categories color everything; projects
-- (and goals, via kind) gather milestones, tasks, and events; habits keep
-- one completion row per day so history is preserved. Calendar days are
-- local dates; instants are timestamptz.

create extension if not exists pgcrypto;

-- Shared trigger: keep updated_at honest.
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  color text not null default 'sage' check (color in ('navy','forest','sage','brown','gray')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  kind text not null default 'project' check (kind in ('project','goal')),
  description text not null default '',
  status text not null default 'active' check (status in ('active','paused','done')),
  category_id uuid references public.categories (id) on delete set null,
  target_date date,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.milestones (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  due_date date,
  completed_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  notes text not null default '',
  status text not null default 'open' check (status in ('open','done')),
  priority text not null default 'normal' check (priority in ('low','normal','high')),
  due_date date,
  focus boolean not null default false,
  project_id uuid references public.projects (id) on delete set null,
  category_id uuid references public.categories (id) on delete set null,
  completed_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '',
  target_per_week int not null default 7 check (target_per_week between 1 and 7),
  category_id uuid references public.categories (id) on delete set null,
  archived boolean not null default false,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.habit_completions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  habit_id uuid not null references public.habits (id) on delete cascade,
  date date not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (habit_id, date)
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  notes text not null default '',
  date date not null,
  start_time time,
  end_time time,
  location text not null default '',
  category_id uuid references public.categories (id) on delete set null,
  project_id uuid references public.projects (id) on delete set null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  date date not null,
  time time,
  task_id uuid references public.tasks (id) on delete cascade,
  done boolean not null default false,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  title text not null default '',
  body text not null check (char_length(body) between 1 and 20000),
  mood text check (mood in ('low','quiet','steady','bright')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '',
  theme text not null default 'system' check (theme in ('system','light','dark')),
  demo_seeded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Indexes for the queries the app actually makes.
create index tasks_user_due_idx on public.tasks (user_id, due_date);
create index tasks_user_status_idx on public.tasks (user_id, status);
create index milestones_project_idx on public.milestones (project_id);
create index habit_completions_habit_date_idx on public.habit_completions (habit_id, date);
create index events_user_date_idx on public.events (user_id, date);
create index reminders_user_date_idx on public.reminders (user_id, date);
create index journal_user_date_idx on public.journal_entries (user_id, date);

-- updated_at triggers.
do $$
declare t text;
begin
  foreach t in array array[
    'categories','projects','milestones','tasks','habits','habit_completions',
    'events','reminders','journal_entries','preferences'
  ] loop
    execute format(
      'create trigger %I_touch before update on public.%I
         for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

-- Row-level security: owner-only, for every operation.
do $$
declare t text;
begin
  foreach t in array array[
    'categories','projects','milestones','tasks','habits','habit_completions',
    'events','reminders','journal_entries','preferences'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated
         using (auth.uid() = user_id)
         with check (auth.uid() = user_id)',
      t || '_owner_all', t);
  end loop;
end $$;
