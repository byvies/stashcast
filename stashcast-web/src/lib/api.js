import { supabase } from '@/lib/supabase';

// Base URL of the FastAPI ML service. Override with VITE_ML_API_URL in .env.
export const ML_API = (import.meta.env.VITE_ML_API_URL || 'http://localhost:8000').replace(/\/$/, '');

export async function mlFetch(path, options = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const headers = new Headers(options.headers || {});

  if (session?.access_token) {
    headers.set('Authorization', `Bearer ${session.access_token}`);
  }

  return fetch(`${ML_API}${path}`, { ...options, headers });
}