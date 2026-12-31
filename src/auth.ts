import {createClient} from "@supabase/supabase-js";
const url=import.meta.env.VITE_SUPABASE_URL;
const key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const supabase=typeof url==="string"&&url.startsWith("https://")&&typeof key==="string"&&key.startsWith("sb_publishable_")
  ?createClient(url,key,{auth:{flowType:"pkce",persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storageKey:"parceliq-auth"}}):null;
