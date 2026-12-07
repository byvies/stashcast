import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://wspcndabunpruanibaur.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndzcGNuZGFidW5wcnVhbmliYXVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI0MTYxMzYsImV4cCI6MjEwNzk5MjEzNn0.5IxFFka-IPc9Sha7gD_QBNLS-ZA7N0mK3k9rQHzThts';

export const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: {
        storage: window.sessionStorage,
        persistSession: true,
        autoRefreshToken: true,
    },
});