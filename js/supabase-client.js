/* ============================================================
   Little Things — Supabase Client & Google Auth Wrapper
   ============================================================ */

(function () {
  "use strict";

  let client = null;

  function isConfigured() {
    const cfg = window.LT_CONFIG || {};
    return (
      Boolean(cfg.SUPABASE_URL) &&
      Boolean(cfg.SUPABASE_PUBLISHABLE_KEY) &&
      !cfg.SUPABASE_URL.includes("PASTE_YOUR_") &&
      !cfg.SUPABASE_PUBLISHABLE_KEY.includes("PASTE_YOUR_")
    );
  }

  function getClient() {
    if (client) return client;
    if (!isConfigured()) return null;
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      return null;
    }
    client = window.supabase.createClient(
      window.LT_CONFIG.SUPABASE_URL,
      window.LT_CONFIG.SUPABASE_PUBLISHABLE_KEY,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      }
    );
    return client;
  }

  function getRedirectUrl() {
    // Returns cleanly to the exact page path (works on localhost AND GitHub Pages subpath)
    return window.location.origin + window.location.pathname;
  }

  async function signInWithGoogle() {
    const sb = getClient();
    if (!sb) throw new Error("Supabase is not configured yet.");
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: getRedirectUrl()
      }
    });
    if (error) throw error;
  }

  async function signOut() {
    const sb = getClient();
    if (!sb) return;
    const { error } = await sb.auth.signOut();
    if (error) throw error;
  }

  window.LT_AUTH = {
    isConfigured,
    getClient,
    signInWithGoogle,
    signOut
  };
})();
