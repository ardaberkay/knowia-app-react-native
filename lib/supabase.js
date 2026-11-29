import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';

// .env: Supabase URL and the public client key. The variable keeps its old
// name, but the value is the new publishable key (sb_publishable_…); the
// legacy anon JWT works too until it is turned off in the dashboard.
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

// Supabase istemcisini oluştur
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: AsyncStorage, 
    persistSession: true,
    autoRefreshToken: true,
    // PKCE: auth links carry a one-time code, exchanged with a verifier kept on this device.
    flowType: 'pkce',
    detectSessionInUrl: false
  },
  // Real-time özelliklerini devre dışı bırak
  realtime: {
    enabled: false
  }
}); 