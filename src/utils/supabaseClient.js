import { createClient } from '@supabase/supabase-js';

// Public Supabase configuration (anon/publishable key only — never embed service_role in frontend)
const DEFAULT_SUPABASE_URL = 'https://lkotkpgwgzmodtikdhxd.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_UJX2pQ_bXTgUjJUyTNcxeQ_D1PT0pn9';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;

export const isCloudConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});

export const testSupabaseConnection = async () => {
  try {
    const { data, error } = await supabase
      .from('departments')
      .select('id')
      .limit(1);

    if (error) {
      return { connected: false, error };
    }
    return { connected: true, error: null, data };
  } catch (err) {
    return { connected: false, error: err };
  }
};
