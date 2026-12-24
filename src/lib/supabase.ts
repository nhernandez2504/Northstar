import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Supabase is optional at runtime: with no env vars the app runs entirely
// on local demonstration data. The anon key is designed to be public —
// row-level security in supabase/schema.sql is what actually protects
// each user's rows. Never put a service_role key in client code.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabaseConfigured = Boolean(url && anonKey);
export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url as string, anonKey as string)
  : null;
