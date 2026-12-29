/* ============================================================
   Little Things — Production Application
   Plain HTML/CSS/JS PWA · Supabase PostgreSQL · Google Auth
   Persistent IndexedDB offline queue · Safe JSON/MD backups
   ============================================================ */

(function () {
  "use strict";

  const A = window.LT_ASSETS;
  const AUTH = window.LT_AUTH;
  const DB = window.LT_DB;
  const OFFLINE = window.LT_OFFLINE;
  const BACKUP = window.LT_BACKUP;

  const CATEGORY_ORDER = ["food", "movement", "hydration"];
  const CATEGORY_META = {
    food: { key: "food", label: "Food", fullLabel: "Food & Nutrition" },
    movement: { key: "movement", label: "Movement", fullLabel: "Movement" },
    hydration: { key: "hydration", label: "Hydration", fullLabel: "Hydration" }
  };
  const MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];
  const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const DOW_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const DOW_SHORT_MON = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const DAILY_MESSAGES = [
    "Small steps taken gently still count as forward. Rest is part of rhythm, too.",
    "You do not need a perfect week for it to be a kind and nourishing one.",
    "An unrecorded day simply means life was busy—nothing is lost or broken.",
    "Doing a little on a quiet day keeps the door open softly for tomorrow.",
    "Three small things are more than enough for this week."
  ];
  const NAV_ITEMS = [
    { key: "home", shortLabel: "Home", fullLabel: "Home", icon: "home" },
    { key: "day", shortLabel: "My Day", fullLabel: "My Day", icon: "day" },
    { key: "habits", shortLabel: "My Habits", fullLabel: "My Habits", icon: "library" },
    { key: "progress", shortLabel: "Progress", fullLabel: "My Progress", icon: "progress" }
  ];

  /* Runtime state */
  const state = {
    mode: "loading", // 'setup' | 'loading' | 'signedOut' | 'app' | 'error'
    errorMessage: "",
    user: null,
    profile: null,
    preferences: null,
    habits: [],
    weeklyPlans: [],
    weeklyHabits: [],
    checkIns: [],
    reflections: [],

    screen: "home",
    selectedDate: null,
    habitsTab: "choose",     // 'choose' | 'library' | 'review'
    progressTab: "weekly",   // 'weekly' | 'daily' | 'monthly' | 'history'
    progressWeekId: null,
    progressDailyFilter: "all",
    progressDailySelected: null,
    progressMonth: { year: new Date().getFullYear(), month: new Date().getMonth() },
    progressMonthSelected: null,

    messageIndex: 0,
    chooseFilter: "any",
    stagedSelection: { food: null, movement: null, hydration: null },
    acceptedSlots: { food: false, movement: false, hydration: false },
    shuffling: { food: false, movement: false, hydration: false },

    libraryCategory: "food",
    libraryFilter: "all",
    librarySearch: "",

    syncStatus: "synced", // 'synced' | 'saving' | 'pending' | 'offline' | 'error'
    pendingCount: 0,
    isSyncing: false,

    modal: null, // null | { type: 'settings' | 'browse' | 'create' | 'editHabit' | 'signOutWarn' | 'restorePreview' }
    toast: null
  };

  let toastTimer = null;
  let reflectionDebounce = null;
  let pendingReflectionDraft = null; // { entryDate, note }
  let weeklyNoteDebounce = null;
  let reviewTimers = {};

  const initialToday = getLocalTodayISO();
  state.selectedDate = initialToday;
  state.progressDailySelected = initialToday;
  state.progressMonthSelected = initialToday;

  /* ============================================================
     Date & Formatting Helpers (Timezone-safe local dates)
     ============================================================ */
  function getLocalTodayISO() {
    const tz = state.preferences?.timezone || DB.detectBrowserTimezone();
    if (tz) {
      try {
        const parts = new Intl.DateTimeFormat("en-CA", {
          timeZone: tz,
          year: "numeric",
          month: "2-digit",
          day: "2-digit"
        }).formatToParts(new Date());
        const y = parts.find((p) => p.type === "year")?.value;
        const m = parts.find((p) => p.type === "month")?.value;
        const d = parts.find((p) => p.type === "day")?.value;
        if (y && m && d) return `${y}-${m}-${d}`;
      } catch {
        // fallback below
      }
    }
    const now = new Date();
    return toISO(now);
  }

  function parseISO(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function toISO(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function addDays(iso, delta) {
    const dt = parseISO(iso);
    dt.setDate(dt.getDate() + delta);
    return toISO(dt);
  }

  function getWeekStartFor(iso, startDay) {
    const dt = parseISO(iso);
    const dow = dt.getDay(); // 0=Sun..6=Sat
    const diff = startDay === "sunday" ? -dow : dow === 0 ? -6 : 1 - dow;
    dt.setDate(dt.getDate() + diff);
    return toISO(dt);
  }

  function getDatesInRange(startISO, endISO) {
    const out = [];
    let cur = startISO;
    let guard = 0;
    while (cur <= endISO && guard < 14) {
      out.push(cur);
      cur = addDays(cur, 1);
      guard++;
    }
    return out;
  }

  function formatLongDate(iso) {
    const dt = parseISO(iso);
    return `${DOW_LONG[dt.getDay()]}, ${dt.getDate()} ${MONTH_NAMES[dt.getMonth()]}`;
  }

  function formatShortDate(iso) {
    const dt = parseISO(iso);
    return `${dt.getDate()} ${MONTH_SHORT[dt.getMonth()]}`;
  }

  function formatPlanLabel(plan) {
    const s = parseISO(plan.week_start_date);
    const e = parseISO(plan.week_end_date);
    if (plan.week_start_date === plan.week_end_date) {
      return `${s.getDate()} ${MONTH_SHORT[s.getMonth()]}`;
    }
    if (s.getMonth() === e.getMonth()) {
      return `${s.getDate()}–${e.getDate()} ${MONTH_SHORT[s.getMonth()]}`;
    }
    return `${s.getDate()} ${MONTH_SHORT[s.getMonth()]}–${e.getDate()} ${MONTH_SHORT[e.getMonth()]}`;
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getGreeting() {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  }

  /* ============================================================
     Data Selectors
     ============================================================ */
  const getHabitById = (id) => state.habits.find((h) => h.id === id);

  function getSlotsForPlan(planId) {
    return state.weeklyHabits.filter((wh) => wh.weekly_plan_id === planId);
  }

  function getSlot(planId, category) {
    return state.weeklyHabits.find((wh) => wh.weekly_plan_id === planId && wh.category === category);
  }

  function isPlanComplete(plan) {
    if (!plan) return false;
    const cats = new Set(getSlotsForPlan(plan.id).map((wh) => wh.category));
    return CATEGORY_ORDER.every((c) => cats.has(c));
  }

  function getLatestPlan() {
    if (!state.weeklyPlans.length) return null;
    return state.weeklyPlans[state.weeklyPlans.length - 1];
  }

  function getPlanForDate(iso) {
    return state.weeklyPlans.find((wp) => wp.week_start_date <= iso && wp.week_end_date >= iso) || null;
  }

  function getCheckIn(iso, category) {
    return state.checkIns.find((ci) => ci.entry_date === iso && ci.category === category) || null;
  }

  function getReflection(iso) {
    return state.reflections.find((r) => r.entry_date === iso) || null;
  }

  function getCountsForPlanCat(plan, category) {
    const dates = getDatesInRange(plan.week_start_date, plan.week_end_date);
    let done = 0, partial = 0, rest = 0, open = 0;
    dates.forEach((d) => {
      const ci = getCheckIn(d, category);
      if (!ci) open++;
      else if (ci.status === "done") done++;
      else if (ci.status === "partial") partial++;
      else if (ci.status === "rest") rest++;
    });
    return { done, partial, rest, open, total: dates.length, recorded: done + partial + rest };
  }

  function getCheckInCountForWeeklyHabit(weeklyHabitId) {
    return state.checkIns.filter((ci) => ci.weekly_habit_id === weeklyHabitId).length;
  }

  /* Determines the exact NEXT valid weekly plan parameters respecting
     continuous dates and any pending Monday <-> Sunday transition. */
  function getNextPlanSpec() {
    const prefs = state.preferences;
    const latest = getLatestPlan();
    const today = getLocalTodayISO();

    if (!latest) {
      return {
        planType: "standard",
        weekStartDay: prefs.week_start_day,
        weekStartDate: getWeekStartFor(today, prefs.week_start_day),
        weekEndDate: addDays(getWeekStartFor(today, prefs.week_start_day), 6),
        isFirst: true,
        isCatchUp: false,
        note: "Start your first gentle 7-day week."
      };
    }

    const startDate = addDays(latest.week_end_date, 1);

    if (prefs.pending_week_start_day && latest.plan_type === "standard") {
      const endDate =
        prefs.week_start_day === "monday" ? addDays(startDate, 5) : startDate;
      return {
        planType: "transition",
        weekStartDay: prefs.week_start_day,
        weekStartDate: startDate,
        weekEndDate: endDate,
        isFirst: false,
        isCatchUp: endDate < today,
        note: `One-time transition bridge (${formatShortDate(startDate)}${endDate !== startDate ? `–${formatShortDate(endDate)}` : ""}) before ${prefs.pending_week_start_day}-start weeks begin on ${formatShortDate(prefs.week_start_effective_date)}.`
      };
    }

    if (prefs.pending_week_start_day && latest.plan_type === "transition") {
      const endDate = addDays(startDate, 6);
      return {
        planType: "standard",
        weekStartDay: prefs.pending_week_start_day,
        weekStartDate: startDate,
        weekEndDate: endDate,
        isFirst: false,
        isCatchUp: endDate < today,
        note: `First standard ${prefs.pending_week_start_day}-start week (${formatShortDate(startDate)}–${formatShortDate(endDate)}).`
      };
    }

    const endDate = addDays(startDate, 6);
    return {
      planType: "standard",
      weekStartDay: prefs.week_start_day,
      weekStartDate: startDate,
      weekEndDate: endDate,
      isFirst: false,
      isCatchUp: endDate < today,
      note: `Next continuous 7-day week (${formatShortDate(startDate)}–${formatShortDate(endDate)}).`
    };
  }

  function ensureStagedDefaults() {
    CATEGORY_ORDER.forEach((cat) => {
      const valid = state.habits.find((h) => h.id === state.stagedSelection[cat] && h.category === cat);
      if (!valid) {
        const pool = state.habits.filter((h) => h.category === cat && !h.is_paused);
        const pick = pool[0] || state.habits.find((h) => h.category === cat);
        state.stagedSelection[cat] = pick ? pick.id : null;
      }
    });
  }

  function backupReminderNeeded() {
    const last = state.preferences?.last_backup_at;
    if (!last) return state.checkIns.length > 0 || state.reflections.length > 0;
    const daysSince = (Date.now() - new Date(last).getTime()) / (1000 * 60 * 60 * 24);
    return daysSince >= 30;
  }

  /* ============================================================
     UI Notifications & Sync Status
     ============================================================ */
  function showToast(msg) {
    state.toast = msg;
    renderToast();
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      state.toast = null;
      renderToast();
    }, 2800);
  }

  function updateSyncPillDOM() {
    const els = document.querySelectorAll("[data-sync-pill]");
    let cls = "sync-pill";
    let label = "Synced";
    if (!navigator.onLine) {
      cls += state.pendingCount ? " is-pending" : " is-offline";
      label = state.pendingCount ? `Offline · ${state.pendingCount} waiting` : "Offline";
    } else if (state.isSyncing || state.syncStatus === "saving") {
      cls += " is-saving";
      label = "Saving…";
    } else if (state.pendingCount > 0) {
      cls += " is-pending";
      label = `${state.pendingCount} unsynced`;
    } else if (state.syncStatus === "error") {
      cls += " is-error";
      label = "Sync paused";
    }
    els.forEach((el) => {
      el.className = cls;
      el.innerHTML = `<span class="sync-dot"></span><span>${esc(label)}</span>`;
    });
  }

  /* ============================================================
     Offline-Safe Persistence & Background Sync Queue
     ============================================================ */
  async function persistSnapshot() {
    if (!state.user) return;
    try {
      await OFFLINE.saveSnapshot(state.user.id, {
        profile: state.profile,
        preferences: state.preferences,
        habits: state.habits,
        weeklyPlans: state.weeklyPlans,
        weeklyHabits: state.weeklyHabits,
        checkIns: state.checkIns,
        reflections: state.reflections
      });
    } catch {
      // Non-fatal if browser blocks IndexedDB (e.g. strict private mode)
    }
  }

  async function queueAndSync(opKey, type, payload) {
    if (!state.user) return;
    const userId = state.user.id;
    state.syncStatus = "saving";
    updateSyncPillDOM();

    try {
      await OFFLINE.enqueue(userId, opKey, type, payload);
      state.pendingCount = await OFFLINE.count(userId);
    } catch {
      // Even if IndexedDB is restricted, still attempt direct save below
    }

    await persistSnapshot();

    if (!navigator.onLine) {
      state.syncStatus = "offline";
      updateSyncPillDOM();
      return;
    }

    await syncPendingOps();
  }

  async function syncPendingOps() {
    if (!state.user || state.isSyncing || !navigator.onLine) return;
    const userId = state.user.id;
    let ops = [];
    try {
      ops = await OFFLINE.getAll(userId);
    } catch {
      state.pendingCount = 0;
      state.syncStatus = "synced";
      updateSyncPillDOM();
      return;
    }

    state.pendingCount = ops.length;
    if (!ops.length) {
      state.syncStatus = "synced";
      updateSyncPillDOM();
      return;
    }

    state.isSyncing = true;
    updateSyncPillDOM();

    let hadError = false;
    for (const op of ops) {
      try {
        await DB.executeQueuedOp(userId, op);
        await OFFLINE.remove(userId, op.opKey);
      } catch (err) {
        hadError = true;
        console.warn("Sync deferred for", op.opKey, err.message);
      }
    }

    state.isSyncing = false;
    try {
      state.pendingCount = await OFFLINE.count(userId);
    } catch {
      state.pendingCount = 0;
    }
    state.syncStatus = hadError ? (state.pendingCount ? "pending" : "error") : "synced";
    updateSyncPillDOM();
    if (!hadError && ops.length > 0) {
      await persistSnapshot();
    }
  }

  async function refreshFromCloud() {
    if (!state.user) return;
    const data = await DB.loadAllUserData(state.user.id);
    Object.assign(state, data);
    ensureStagedDefaults();
    const today = getLocalTodayISO();
    if (!state.selectedDate) state.selectedDate = today;
    const latest = getLatestPlan();
    if (latest && !state.weeklyPlans.some((p) => p.id === state.progressWeekId)) {
      state.progressWeekId = latest.id;
    }
    await persistSnapshot();
  }

  async function flushReflectionDraftNow() {
    if (!pendingReflectionDraft || !state.user) return;
    if (reflectionDebounce) {
      clearTimeout(reflectionDebounce);
      reflectionDebounce = null;
    }
    const { entryDate, note } = pendingReflectionDraft;
    pendingReflectionDraft = null;
    const trimmed = note.trim();
    if (trimmed) {
      await queueAndSync(`ref::${entryDate}`, "reflection_upsert", {
        entryDate,
        note,
        clientUpdatedAt: new Date().toISOString()
      });
    } else {
      await queueAndSync(`ref::${entryDate}`, "reflection_delete", { entryDate });
    }
  }

  function navigate(screen, opts = {}) {
    flushReflectionDraftNow();
    state.screen = screen;
    if (opts.date) state.selectedDate = opts.date;
    if (opts.habitsTab) state.habitsTab = opts.habitsTab;
    if (opts.progressTab) state.progressTab = opts.progressTab;
    renderApp();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ============================================================
     Shared UI Snippets
     ============================================================ */
  const categoryBadgeHTML = (cat) =>
    `<span class="cat-badge cat-badge--${cat}">${A.icons[cat]}<span>${esc(CATEGORY_META[cat].fullLabel)}</span></span>`;

  function statusChipHTML(status) {
    if (status === "done") return `<span class="today-status-chip today-status-chip--done">${A.icons.check} Done</span>`;
    if (status === "partial") return `<span class="today-status-chip today-status-chip--partial">${A.icons.partial} A Little</span>`;
    if (status === "rest") return `<span class="today-status-chip today-status-chip--rest">${A.icons.rest} Rest Day</span>`;
    return `<span class="today-status-chip today-status-chip--open">${A.icons.unrecorded} Not recorded</span>`;
  }

  /* ============================================================
     Non-App Screens (Setup, Sign-In, Loading, Error)
     ============================================================ */
  function renderAuthOrStatus() {
    const root = document.getElementById("app-root");

    if (state.mode === "loading") {
      root.innerHTML = `
        <div class="loading-screen">
          <div class="loading-logo">${A.logo}</div>
          <span>Opening Little Things…</span>
        </div>`;
      return;
    }

    if (state.mode === "setup") {
      root.innerHTML = `
        <div class="auth-shell">
          <div class="auth-card">
            <div class="auth-sprig">${A.cornerSprig}</div>
            <div class="auth-logo">${A.logo}</div>
            <h1 class="auth-title">Little Things</h1>
            <p class="auth-subtitle">Almost ready — add your two public Supabase values to connect this app to your database.</p>
            <div class="setup-box">
              Open <code>js/config.js</code> and paste your:
              <ul style="margin:8px 0 0;padding-left:18px;">
                <li><strong>Project URL</strong></li>
                <li><strong>Publishable (anon) key</strong></li>
              </ul>
              <p style="margin:8px 0 0;color:var(--ink-muted);">Never paste a Secret / service_role key or Google Client Secret.</p>
            </div>
            <button type="button" class="btn btn-primary btn-block" style="margin-top:16px;" onclick="window.location.reload()">I've updated config.js — Refresh</button>
          </div>
        </div>`;
      return;
    }

    if (state.mode === "error") {
      root.innerHTML = `
        <div class="auth-shell">
          <div class="auth-card">
            <div class="auth-logo">${A.logo}</div>
            <h1 class="auth-title" style="font-size:1.6rem;">A quiet pause</h1>
            <p class="auth-subtitle">${esc(state.errorMessage || "Could not connect to your notebook right now.")}</p>
            <p style="font-size:0.84rem;color:var(--ink-muted);margin:0 0 18px;">If your free Supabase project paused after 7 idle days, click <strong>Restore project</strong> in your Supabase dashboard, then try again.</p>
            <button type="button" class="btn btn-primary btn-block" id="retry-boot-btn">Try again</button>
          </div>
        </div>`;
      document.getElementById("retry-boot-btn")?.addEventListener("click", () => boot());
      return;
    }

    if (state.mode === "signedOut") {
      root.innerHTML = `
        <div class="auth-shell">
          <div class="auth-card">
            <div class="auth-sprig">${A.cornerSprig}</div>
            <div class="auth-logo">${A.logo}</div>
            <h1 class="auth-title">Little Things</h1>
            <p class="auth-subtitle">Three small, gentle habits each week for food, movement, and hydration — with space for quiet reflection.</p>
            <button type="button" class="btn-google" id="google-sign-in-btn">
              ${A.icons.google}
              <span>Continue with Google</span>
            </button>
            <p class="auth-reassure">
              Your habits, check-ins, and journal notes are private to your account and never shared.
              <br /><a href="./privacy.html">Read our plain-English privacy policy</a>
            </p>
          </div>
        </div>`;
      document.getElementById("google-sign-in-btn")?.addEventListener("click", async () => {
        try {
          await AUTH.signInWithGoogle();
        } catch (err) {
          showToast(err.message || "Could not open Google sign-in.");
        }
      });
    }
  }

  /* ============================================================
     Main App Shell
     ============================================================ */
  function renderApp() {
    const root = document.getElementById("app-root");
    const navSidebar = NAV_ITEMS.map(
      (item) => `
      <button type="button" class="sidebar-nav-btn ${state.screen === item.key ? "is-active" : ""}" data-nav="${item.key}">
        ${A.icons[item.icon]}<span>${esc(item.fullLabel)}</span>
      </button>`
    ).join("");
    const navBottom = NAV_ITEMS.map(
      (item) => `
      <button type="button" class="bottom-nav-btn ${state.screen === item.key ? "is-active" : ""}" data-nav="${item.key}" aria-current="${state.screen === item.key ? "page" : "false"}">
        ${A.icons[item.icon]}<span>${esc(item.shortLabel)}</span>
      </button>`
    ).join("");

    let screenHTML = "";
    if (state.screen === "home") screenHTML = renderHome();
    if (state.screen === "day") screenHTML = renderMyDay();
    if (state.screen === "habits") screenHTML = renderMyHabits();
    if (state.screen === "progress") screenHTML = renderMyProgress();

    root.innerHTML = `
      <div class="app-shell">
        <aside class="desktop-sidebar" aria-label="Primary navigation">
          <div class="sidebar-brand">
            <div class="brand-lockup">
              <div class="brand-mark">${A.logo}</div>
              <div>
                <div class="brand-name">Little Things</div>
                <span class="brand-tagline">Gentle weekly habits</span>
              </div>
            </div>
          </div>
          <nav class="sidebar-nav">${navSidebar}</nav>
          <div class="sidebar-sprig">${A.sidebarSprig}</div>
          <div class="sidebar-footer">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 2px;">
              <span class="sync-pill" data-sync-pill><span class="sync-dot"></span><span>Synced</span></span>
            </div>
            <button class="sidebar-utility-btn" type="button" data-open-settings>
              ${A.icons.settings}<span>Settings &amp; Backups</span>
            </button>
          </div>
        </aside>

        <header class="mobile-header">
          <div class="brand-lockup">
            <div class="brand-mark">${A.logo}</div>
            <div>
              <div class="brand-name">Little Things</div>
              <span class="brand-tagline">Gentle weekly habits</span>
            </div>
          </div>
          <div class="header-actions">
            <span class="sync-pill" data-sync-pill><span class="sync-dot"></span><span>Synced</span></span>
            <button type="button" class="icon-btn" data-open-settings aria-label="Settings and backups">${A.icons.settings}</button>
          </div>
        </header>

        <main class="main-canvas" id="main-canvas" tabindex="-1">${screenHTML}</main>
        <nav class="bottom-nav" aria-label="Primary navigation">${navBottom}</nav>
      </div>`;

    document.querySelectorAll("[data-nav]").forEach((btn) =>
      btn.addEventListener("click", () => navigate(btn.dataset.nav))
    );
    document.querySelectorAll("[data-open-settings]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.modal = { type: "settings" };
        renderModal();
      })
    );

    if (state.screen === "home") bindHome();
    if (state.screen === "day") bindMyDay();
    if (state.screen === "habits") bindMyHabits();
    if (state.screen === "progress") bindMyProgress();

    updateSyncPillDOM();
  }

  /* ============================================================
     Screen 1: Home
     ============================================================ */
  function renderHome() {
    const today = getLocalTodayISO();
    const msg = DAILY_MESSAGES[state.messageIndex % DAILY_MESSAGES.length];
    const activePlan = getPlanForDate(today) || getLatestPlan();
    const backupDue = backupReminderNeeded();
    const needsFirstWeek = !state.weeklyPlans.length;
    const isBehind = activePlan && activePlan.week_end_date < today;

    let bodyHTML = "";
    if (needsFirstWeek) {
      bodyHTML = `
        <div class="onboarding-card">
          <h2>Welcome to your quiet notebook</h2>
          <p>Your personal library is ready with <strong>${state.habits.length}</strong> gentle starter habits. Choose just three for your first 7-day week — one Food, one Movement, and one Hydration.</p>
          <button type="button" class="btn btn-primary" id="onboard-choose-btn">
            ${A.icons.choose}<span>Choose my first 3 habits</span>
          </button>
        </div>`;
    } else if (!isPlanComplete(activePlan)) {
      bodyHTML = `
        <div class="warning-banner">
          ${A.icons.alert}
          <span>Your weekly plan for <strong>${formatPlanLabel(activePlan)}</strong> does not have all three habits configured yet. Open My Habits to review.</span>
        </div>`;
    } else {
      const dates = getDatesInRange(activePlan.week_start_date, activePlan.week_end_date);
      const isTodayInPlan = today >= activePlan.week_start_date && today <= activePlan.week_end_date;
      const totalRecorded = CATEGORY_ORDER.reduce(
        (s, c) => s + getCountsForPlanCat(activePlan, c).recorded,
        0
      );

      const catchUpBanner = isBehind
        ? `<div class="context-banner">
            ${A.icons.history}
            <span>Your latest week ended on <strong>${formatShortDate(activePlan.week_end_date)}</strong>. Ready for the next week? <button type="button" class="text-link-btn" id="home-plan-next">Plan next week</button></span>
          </div>`
        : "";

      const cards = CATEGORY_ORDER.map((cat) => {
        const slot = getSlot(activePlan.id, cat);
        const todayCi = isTodayInPlan ? getCheckIn(today, cat) : null;
        const todayStatus = todayCi ? todayCi.status : null;
        const counts = getCountsForPlanCat(activePlan, cat);

        const dots = dates
          .map((iso) => {
            const ci = getCheckIn(iso, cat);
            const v = ci ? ci.status : null;
            const dObj = parseISO(iso);
            const dow = DOW_SHORT_MON[(dObj.getDay() + 6) % 7][0];
            const cls = v ? `week-dot--${v}` : "week-dot--open";
            const icon = v === "done" ? A.icons.check : v === "partial" ? A.icons.partial : v === "rest" ? A.icons.rest : "";
            return `
              <button type="button" class="week-day ${iso === today ? "is-today" : ""}" data-open-day="${iso}" aria-label="Open ${formatLongDate(iso)}">
                <span class="week-dot ${cls}">${icon}</span>
                <span class="week-day-label">${dow}</span>
              </button>`;
          })
          .join("");

        const parts = [];
        if (counts.done) parts.push(`${counts.done} done`);
        if (counts.partial) parts.push(`${counts.partial} a little`);
        if (counts.rest) parts.push(`${counts.rest} rest`);
        const summary = parts.length ? parts.join(" · ") : "Not recorded yet this week";

        return `
          <article class="card habit-card ${todayStatus ? `is-${todayStatus}` : ""}">
            <div class="habit-card-top">
              ${categoryBadgeHTML(cat)}
              ${isTodayInPlan ? statusChipHTML(todayStatus) : `<span class="section-meta">${formatPlanLabel(activePlan)}</span>`}
            </div>
            <h3 class="habit-card-title">${esc(slot.title_snapshot)}</h3>
            <p class="habit-card-tip">${esc(slot.tip_snapshot)}</p>
            <div class="week-strip">${dots}</div>
            <div class="unrecord-note">
              <span>${esc(summary)}</span>
              <span>Tap a day to view or edit</span>
            </div>
            ${
              isTodayInPlan
                ? `<div class="checkin-row">
                    <button type="button" class="checkin-btn ${todayStatus === "done" ? "is-selected--done" : ""}" data-home-check="${cat}" data-home-val="done">${A.icons.check}<span>Done</span></button>
                    <button type="button" class="checkin-btn ${todayStatus === "partial" ? "is-selected--partial" : ""}" data-home-check="${cat}" data-home-val="partial">${A.icons.partial}<span>A Little</span></button>
                    <button type="button" class="checkin-btn ${todayStatus === "rest" ? "is-selected--rest" : ""}" data-home-check="${cat}" data-home-val="rest">${A.icons.rest}<span>Rest Day</span></button>
                  </div>`
                : ""
            }
          </article>`;
      }).join("");

      bodyHTML = `
        ${catchUpBanner}
        <div class="section-label">
          <h2>My Little Things</h2>
          <span class="section-meta">${totalRecorded} recorded this week</span>
        </div>
        <div class="card-stack">${cards}</div>`;
    }

    const todayRef = getReflection(today);

    return `
      <section class="screen">
        <div class="screen-hero">
          <div class="hero-sprig">${A.cornerSprig}</div>
          <div class="hero-content">
            <span class="eyebrow-pill">${activePlan ? esc(formatPlanLabel(activePlan)) : "Ready to begin"}</span>
            <h1 class="screen-title">${getGreeting()}</h1>
            <p class="screen-subtitle">${formatLongDate(today)} — three small things for this week.</p>
          </div>
        </div>

        <div class="daily-message-card">
          <div class="daily-message-icon">${A.icons.spark}</div>
          <div class="daily-message-body">
            <p class="daily-message-text">“${esc(msg)}”</p>
            <button type="button" class="daily-message-action" id="next-message-btn">Another gentle thought ${A.icons.arrowRight}</button>
          </div>
        </div>

        ${
          backupDue
            ? `<div class="context-banner" style="justify-content:space-between;flex-wrap:wrap;">
                <span style="display:inline-flex;align-items:center;gap:8px;">${A.icons.download}<span>A gentle monthly reminder to save a private backup copy.</span></span>
                <button type="button" class="text-link-btn" id="home-backup-open">Back up now</button>
              </div>`
            : ""
        }

        ${bodyHTML}

        <div class="botanical-divider">${A.divider}</div>

        <button type="button" class="reflection-invite" id="home-open-day">
          <div class="reflection-invite-icon">${A.icons.feather}</div>
          <div class="reflection-invite-text">
            <h3 class="reflection-invite-title">Open My Day</h3>
            <p class="reflection-invite-desc">${
              todayRef && todayRef.note.trim()
                ? esc(todayRef.note.slice(0, 88) + (todayRef.note.length > 88 ? "…" : ""))
                : "Optional space for gratitude, a small win, or a quiet thought from today."
            }</p>
          </div>
          <span class="reflection-invite-arrow">${A.icons.arrowRight}</span>
        </button>

        <div class="quiet-link-row">
          <button type="button" class="quiet-link-btn" id="home-open-habits">${A.icons.choose}<span>Manage My Habits</span></button>
          <button type="button" class="quiet-link-btn" id="home-open-progress">${A.icons.progress}<span>See My Progress</span></button>
        </div>
      </section>`;
  }

  async function toggleCheckIn(plan, iso, cat, desiredStatus) {
    const slot = getSlot(plan.id, cat);
    if (!slot) return;
    const existing = getCheckIn(iso, cat);
    const nextStatus = existing && existing.status === desiredStatus ? null : desiredStatus;
    const nowIso = new Date().toISOString();

    if (nextStatus === null) {
      state.checkIns = state.checkIns.filter((c) => !(c.entry_date === iso && c.category === cat));
      renderApp();
      showToast("Left unrecorded");
      await queueAndSync(`ci::${iso}::${cat}`, "check_in_delete", { entryDate: iso, category: cat });
    } else {
      const updated = {
        user_id: state.user.id,
        weekly_habit_id: slot.id,
        entry_date: iso,
        category: cat,
        status: nextStatus,
        client_updated_at: nowIso,
        updated_at: nowIso
      };
      const idx = state.checkIns.findIndex((c) => c.entry_date === iso && c.category === cat);
      if (idx >= 0) state.checkIns[idx] = { ...state.checkIns[idx], ...updated };
      else state.checkIns.push(updated);
      renderApp();
      const labels = { done: "Marked Done", partial: "A little counts too", rest: "Rest Day recorded" };
      showToast(labels[nextStatus]);
      await queueAndSync(`ci::${iso}::${cat}`, "check_in_upsert", {
        weeklyHabitId: slot.id,
        entryDate: iso,
        category: cat,
        status: nextStatus,
        clientUpdatedAt: nowIso
      });
    }
  }

  function bindHome() {
    document.getElementById("next-message-btn")?.addEventListener("click", () => {
      state.messageIndex = (state.messageIndex + 1) % DAILY_MESSAGES.length;
      renderApp();
    });
    document.getElementById("onboard-choose-btn")?.addEventListener("click", () =>
      navigate("habits", { habitsTab: "choose" })
    );
    document.getElementById("home-plan-next")?.addEventListener("click", () =>
      navigate("habits", { habitsTab: "choose" })
    );
    document.getElementById("home-backup-open")?.addEventListener("click", () => {
      state.modal = { type: "settings" };
      renderModal();
    });
    document.querySelectorAll("[data-home-check]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const today = getLocalTodayISO();
        const plan = getPlanForDate(today);
        if (plan) toggleCheckIn(plan, today, btn.dataset.homeCheck, btn.dataset.homeVal);
      })
    );
    document.querySelectorAll("[data-open-day]").forEach((btn) =>
      btn.addEventListener("click", () => navigate("day", { date: btn.dataset.openDay }))
    );
    document.getElementById("home-open-day")?.addEventListener("click", () =>
      navigate("day", { date: getLocalTodayISO() })
    );
    document.getElementById("home-open-habits")?.addEventListener("click", () =>
      navigate("habits", { habitsTab: "choose" })
    );
    document.getElementById("home-open-progress")?.addEventListener("click", () =>
      navigate("progress", { progressTab: "weekly" })
    );
  }

  /* ============================================================
     Screen 2: My Day (Date-linked check-ins + 1 optional note)
     ============================================================ */
  function renderMyDay() {
    const today = getLocalTodayISO();
    const iso = state.selectedDate || today;
    const isToday = iso === today;
    const plan = getPlanForDate(iso);
    const complete = isPlanComplete(plan);
    const ref = getReflection(iso);
    const noteText = ref ? ref.note : "";

    const stripDates = plan
      ? getDatesInRange(plan.week_start_date, plan.week_end_date)
      : getDatesInRange(
          getWeekStartFor(iso, state.preferences.week_start_day),
          addDays(getWeekStartFor(iso, state.preferences.week_start_day), 6)
        );

    const dayStrip = stripDates
      .map((d) => {
        const dt = parseISO(d);
        const dow = DOW_SHORT_MON[(dt.getDay() + 6) % 7];
        const dots = CATEGORY_ORDER.map((c) => {
          const ci = getCheckIn(d, c);
          return `<span class="mini-dot ${ci ? `mini-dot--${ci.status}` : ""}"></span>`;
        }).join("");
        return `
          <button type="button" class="day-strip-btn ${d === iso ? "is-selected" : ""} ${d === today ? "is-today" : ""}" data-select-date="${d}">
            <span class="day-strip-dow">${dow}</span>
            <span class="day-strip-num">${dt.getDate()}</span>
            <span class="day-strip-dots">${dots}</span>
          </button>`;
      })
      .join("");

    let checkSection = "";
    if (!plan) {
      checkSection = `
        <div class="context-banner">
          ${A.icons.info}
          <span>No weekly habit plan covers ${formatShortDate(iso)} yet. You can still write a reflection below, or <button type="button" class="text-link-btn" id="day-go-habits">set up your week in My Habits</button>.</span>
        </div>`;
    } else if (!complete) {
      checkSection = `
        <div class="warning-banner">
          ${A.icons.alert}
          <span>This week's plan is incomplete (fewer than 3 habits configured).</span>
        </div>`;
    } else {
      checkSection = `<div class="card-stack">${CATEGORY_ORDER.map((cat) => {
        const slot = getSlot(plan.id, cat);
        const ci = getCheckIn(iso, cat);
        const st = ci ? ci.status : null;
        return `
          <article class="card habit-card ${st ? `is-${st}` : ""}">
            <div class="habit-card-top">
              ${categoryBadgeHTML(cat)}
              ${statusChipHTML(st)}
            </div>
            <h3 class="habit-card-title">${esc(slot.title_snapshot)}</h3>
            <p class="habit-card-tip">${esc(slot.tip_snapshot)}</p>
            <div class="checkin-row">
              <button type="button" class="checkin-btn ${st === "done" ? "is-selected--done" : ""}" data-day-check="${cat}" data-day-val="done">${A.icons.check}<span>Done</span></button>
              <button type="button" class="checkin-btn ${st === "partial" ? "is-selected--partial" : ""}" data-day-check="${cat}" data-day-val="partial">${A.icons.partial}<span>A Little</span></button>
              <button type="button" class="checkin-btn ${st === "rest" ? "is-selected--rest" : ""}" data-day-check="${cat}" data-day-val="rest">${A.icons.rest}<span>Rest Day</span></button>
            </div>
            <div class="unrecord-note">
              <span>${st ? `Recorded for ${formatShortDate(iso)}` : "Not recorded yet — distinct from Rest Day"}</span>
              ${st ? `<button type="button" class="text-link-btn" data-day-clear="${cat}">Leave unrecorded</button>` : ""}
            </div>
          </article>`;
      }).join("")}</div>`;
    }

    return `
      <section class="screen">
        <div class="screen-hero">
          <div class="hero-sprig">${A.cornerSprig}</div>
          <div class="hero-content">
            <span class="eyebrow">${isToday ? "Today" : iso > today ? "Upcoming" : "Past day"}${plan ? ` · ${esc(formatPlanLabel(plan))}` : ""}</span>
            <h1 class="screen-title">My Day</h1>
            <p class="screen-subtitle">Record your three daily choices and add one optional reflection note.</p>
          </div>
        </div>

        <div class="stepper-bar">
          <button type="button" class="stepper-arrow" id="day-prev-btn" aria-label="Previous day">${A.icons.chevronLeft}</button>
          <div class="stepper-center">
            <div class="stepper-title">${formatLongDate(iso)}</div>
            <div class="stepper-sub">${plan ? (plan.plan_type === "transition" ? "Transition bridge week" : `Week ${formatPlanLabel(plan)}`) : "Open date"}</div>
          </div>
          <button type="button" class="stepper-arrow" id="day-next-btn" aria-label="Next day">${A.icons.chevronRight}</button>
        </div>

        <div class="date-jump-row">
          <label class="date-picker-wrap">
            ${A.icons.calendar}<span>Jump to any date</span>
            <input type="date" class="date-picker-input" id="day-date-input" value="${iso}" aria-label="Choose a calendar date" />
          </label>
          ${!isToday ? `<button type="button" class="pill-btn" id="day-jump-today">Back to Today</button>` : ""}
        </div>

        <div class="day-strip" style="grid-template-columns:repeat(${stripDates.length}, 1fr);">${dayStrip}</div>

        ${checkSection}

        <div class="botanical-divider">${A.divider}</div>

        <div class="journal-card">
          <label class="journal-prompt-label" for="my-day-note">Reflection &amp; Journal</label>
          <p class="journal-prompt-hint">Optional — write something positive about your day, something you're grateful for, an achievement, a thought, or anything else you want to remember.</p>
          <textarea class="journal-textarea journal-textarea--tall" id="my-day-note" placeholder="A word, a sentence, or leave this page open and quiet…">${esc(noteText)}</textarea>
          <div class="journal-save-note">
            <span>Linked to ${formatLongDate(iso)}</span>
            <span class="save-whisper" id="day-save-whisper">${A.icons.check} Auto-saves privately</span>
          </div>
        </div>
      </section>`;
  }

  function bindMyDay() {
    const iso = state.selectedDate || getLocalTodayISO();
    const plan = getPlanForDate(iso);

    document.getElementById("day-prev-btn")?.addEventListener("click", () => navigate("day", { date: addDays(iso, -1) }));
    document.getElementById("day-next-btn")?.addEventListener("click", () => navigate("day", { date: addDays(iso, 1) }));
    document.getElementById("day-jump-today")?.addEventListener("click", () => navigate("day", { date: getLocalTodayISO() }));
    document.getElementById("day-go-habits")?.addEventListener("click", () => navigate("habits", { habitsTab: "choose" }));
    document.getElementById("day-date-input")?.addEventListener("change", (e) => {
      if (e.target.value) navigate("day", { date: e.target.value });
    });
    document.querySelectorAll("[data-select-date]").forEach((btn) =>
      btn.addEventListener("click", () => navigate("day", { date: btn.dataset.selectDate }))
    );
    document.querySelectorAll("[data-day-check]").forEach((btn) =>
      btn.addEventListener("click", () => {
        if (plan) toggleCheckIn(plan, iso, btn.dataset.dayCheck, btn.dataset.dayVal);
      })
    );
    document.querySelectorAll("[data-day-clear]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const cat = btn.dataset.dayClear;
        const ci = getCheckIn(iso, cat);
        if (plan && ci) toggleCheckIn(plan, iso, cat, ci.status);
      })
    );

    document.getElementById("my-day-note")?.addEventListener("input", (e) => {
      const value = e.target.value;
      const idx = state.reflections.findIndex((r) => r.entry_date === iso);
      const nowIso = new Date().toISOString();
      if (idx >= 0) {
        state.reflections[idx] = { ...state.reflections[idx], note: value, updated_at: nowIso };
      } else {
        state.reflections.push({ user_id: state.user.id, entry_date: iso, note: value, updated_at: nowIso });
      }
      pendingReflectionDraft = { entryDate: iso, note: value };
      const w = document.getElementById("day-save-whisper");
      if (w) w.innerHTML = `${A.icons.spark} Saving…`;
      if (reflectionDebounce) clearTimeout(reflectionDebounce);
      reflectionDebounce = setTimeout(async () => {
        await flushReflectionDraftNow();
        const w2 = document.getElementById("day-save-whisper");
        if (w2) w2.innerHTML = `${A.icons.check} ${navigator.onLine ? "Saved to your account" : "Saved offline — will sync"}`;
      }, 800);
    });
  }

  /* ============================================================
     Screen 3: My Habits (This Week | Library | Review)
     ============================================================ */
  function getEligibleShufflePool(cat) {
    let pool = state.habits.filter((h) => h.category === cat && !h.is_paused);
    if (state.chooseFilter === "tiny") pool = pool.filter((h) => h.effort === "Tiny");
    if (state.chooseFilter === "at home") pool = pool.filter((h) => (h.tags || []).includes("at home"));
    if (state.chooseFilter === "favourites") pool = pool.filter((h) => h.is_favourite);
    return pool.length ? pool : state.habits.filter((h) => h.category === cat && !h.is_paused);
  }

  function shuffleCategory(cat) {
    if (state.shuffling[cat]) return;
    const pool = getEligibleShufflePool(cat);
    if (!pool.length) return;
    const alts = pool.filter((h) => h.id !== state.stagedSelection[cat]);
    const target = alts.length ? alts : pool;
    state.acceptedSlots[cat] = false;
    state.shuffling[cat] = true;
    const card = document.querySelector(`[data-choose-card="${cat}"]`);
    card?.classList.add("is-shuffling");
    card?.querySelector(".shuffle-content")?.classList.add("is-cycling-out");
    let step = 0;
    const maxSteps = Math.min(3, target.length);
    const tick = () => {
      step++;
      const pick = target[Math.floor(Math.random() * target.length)];
      state.stagedSelection[cat] = pick.id;
      if (step >= maxSteps) {
        state.shuffling[cat] = false;
        renderApp();
        document.querySelector(`[data-choose-card="${cat}"] .shuffle-content`)?.classList.add("is-cycling-in");
      } else {
        const t = card?.querySelector(".choose-habit-title");
        const p = card?.querySelector(".choose-habit-tip");
        if (t && p) { t.textContent = pick.title; p.textContent = pick.tip; }
        setTimeout(tick, 120);
      }
    };
    setTimeout(tick, 150);
  }

  function renderMyHabits() {
    const tabs = [
      { key: "choose", label: "This Week", icon: "choose" },
      { key: "library", label: "Library", icon: "library" },
      { key: "review", label: "Review", icon: "review" }
    ];
    let inner = "";
    if (state.habitsTab === "choose") inner = renderHabitsChoose();
    if (state.habitsTab === "library") inner = renderHabitsLibrary();
    if (state.habitsTab === "review") inner = renderHabitsReview();

    return `
      <section class="screen">
        <div class="screen-hero">
          <div class="hero-sprig">${A.cornerSprig}</div>
          <div class="hero-content">
            <span class="eyebrow">${state.habits.length} habits in your library</span>
            <h1 class="screen-title">My Habits</h1>
            <p class="screen-subtitle">Plan your next continuous week, browse or add personal habits, and review past experiments gently.</p>
          </div>
        </div>
        <div class="segmented" role="tablist">
          ${tabs.map((t) => `<button type="button" class="segmented-btn ${state.habitsTab === t.key ? "is-active" : ""}" data-habits-tab="${t.key}">${A.icons[t.icon]}<span>${t.label}</span></button>`).join("")}
        </div>
        ${inner}
      </section>`;
  }

  function renderHabitsChoose() {
    ensureStagedDefaults();
    const spec = getNextPlanSpec();
    const acceptedCount = CATEGORY_ORDER.filter((c) => state.acceptedSlots[c]).length;
    const filters = [
      { key: "any", label: "Any pace" },
      { key: "tiny", label: "Tiny" },
      { key: "at home", label: "At home" },
      { key: "favourites", label: "Favourites" }
    ];

    const cards = CATEGORY_ORDER.map((cat) => {
      const h = getHabitById(state.stagedSelection[cat]);
      if (!h) return "";
      const accepted = state.acceptedSlots[cat];
      return `
        <article class="card choose-card ${accepted ? "is-accepted" : ""}" data-choose-card="${cat}">
          <div class="choose-card-head">
            ${categoryBadgeHTML(cat)}
            ${accepted ? `<span class="accepted-tag">${A.icons.check} Accepted</span>` : `<span class="open-tag">Suggested idea</span>`}
          </div>
          <div class="shuffle-stage">
            <div class="shuffle-content">
              <h3 class="choose-habit-title">${esc(h.title)}</h3>
              <p class="choose-habit-tip">${esc(h.tip)}</p>
              <div class="meta-chips">
                <span class="meta-chip meta-chip--effort">${esc(h.effort)}</span>
                ${h.is_favourite ? `<span class="meta-chip meta-chip--custom">Favourite</span>` : ""}
                ${(h.tags || []).map((t) => `<span class="meta-chip">${esc(t)}</span>`).join("")}
              </div>
            </div>
          </div>
          <div class="choose-actions">
            <button type="button" class="btn btn-accept-slot ${accepted ? "btn-sage" : "btn-primary"}" data-accept-cat="${cat}">${A.icons.check}<span>${accepted ? "Accepted" : "Use this one"}</span></button>
            <button type="button" class="btn btn-soft" data-shuffle-cat="${cat}"><span class="shuffle-spin-icon">${A.icons.shuffle}</span><span>Try another</span></button>
            <button type="button" class="btn btn-ghost" data-browse-cat="${cat}">${A.icons.list}<span>Browse</span></button>
          </div>
        </article>`;
    }).join("");

    return `
      <div class="context-banner">
        ${A.icons.calendar}
        <span>${spec.planType === "transition" ? `<strong>Transition bridge:</strong> ` : ""}${esc(spec.note)}</span>
      </div>
      <div class="choose-toolbar">
        <div class="pill-row" style="margin-bottom:0">
          ${filters.map((f) => `<button type="button" class="pill-btn ${state.chooseFilter === f.key ? "is-active" : ""}" data-choose-filter="${f.key}">${f.label}</button>`).join("")}
        </div>
        <button type="button" class="btn btn-ghost btn-sm" id="shuffle-all-btn">${A.icons.shuffle}<span>Shuffle unlocked</span></button>
      </div>
      <div class="card-stack">${cards}</div>
      <div class="commit-bar">
        <p class="commit-bar-text"><strong>${acceptedCount} of 3</strong> accepted for <strong>${formatShortDate(spec.weekStartDate)}${spec.weekEndDate !== spec.weekStartDate ? `–${formatShortDate(spec.weekEndDate)}` : ""}</strong>.</p>
        <button type="button" class="btn btn-primary" id="create-plan-btn"><span>${spec.isFirst ? "Start first week" : spec.planType === "transition" ? "Create transition bridge" : "Start this week"}</span>${A.icons.arrowRight}</button>
      </div>`;
  }

  function renderHabitsLibrary() {
    const cat = state.libraryCategory;
    const latest = getLatestPlan();
    let list = state.habits.filter((h) => h.category === cat);
    if (state.libraryFilter === "favourites") list = list.filter((h) => h.is_favourite);
    if (state.libraryFilter === "tiny") list = list.filter((h) => h.effort === "Tiny");
    if (state.libraryFilter === "custom") list = list.filter((h) => h.is_custom);
    if (state.libraryFilter === "paused") list = list.filter((h) => h.is_paused);
    const q = state.librarySearch.trim().toLowerCase();
    if (q) {
      list = list.filter((h) =>
        h.title.toLowerCase().includes(q) ||
        (h.tip || "").toLowerCase().includes(q) ||
        (h.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    }

    const catPills = CATEGORY_ORDER.map((k) => {
      const cnt = state.habits.filter((h) => h.category === k).length;
      return `<button type="button" class="pill-btn ${cat === k ? "is-active" : ""}" data-lib-cat="${k}">${A.icons[k]}<span>${CATEGORY_META[k].label} (${cnt})</span></button>`;
    }).join("");

    const filterPills = [
      { key: "all", label: "All" },
      { key: "favourites", label: "Favourites" },
      { key: "tiny", label: "Tiny" },
      { key: "custom", label: "Personal" },
      { key: "paused", label: "Paused" }
    ];

    const body = list.length
      ? `<div class="card-stack">${list.map((h) => {
          const curSlot = latest ? getSlot(latest.id, h.category) : null;
          const isCurrent = curSlot && curSlot.habit_id === h.id;
          const slotHasCheckIns = curSlot ? getCheckInCountForWeeklyHabit(curSlot.id) > 0 : false;
          return `
            <article class="card lib-card ${h.is_paused ? "habit-paused" : ""}">
              <div class="lib-card-row">
                <div style="flex:1">
                  <h3 class="lib-card-title">${esc(h.title)}</h3>
                  <p class="lib-card-tip">${esc(h.tip)}</p>
                  <div class="meta-chips">
                    <span class="meta-chip meta-chip--effort">${esc(h.effort)}</span>
                    ${h.is_custom ? `<span class="meta-chip meta-chip--custom">Personal</span>` : ""}
                    ${h.is_paused ? `<span class="meta-chip">Paused</span>` : ""}
                    ${(h.tags || []).map((t) => `<span class="meta-chip">${esc(t)}</span>`).join("")}
                  </div>
                </div>
                <button type="button" class="fav-btn ${h.is_favourite ? "is-fav" : ""}" data-fav-id="${h.id}" aria-label="Toggle favourite">${h.is_favourite ? A.icons.heartFill : A.icons.heart}</button>
              </div>
              <div class="lib-card-foot">
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="text-link-btn" data-pause-id="${h.id}">${h.is_paused ? "Unpause" : "Pause"}</button>
                  <button type="button" class="text-link-btn" data-edit-habit="${h.id}">Edit</button>
                </div>
                ${
                  isCurrent
                    ? `<span class="active-week-pill">${A.icons.check} Active this week</span>`
                    : latest && !slotHasCheckIns && !h.is_paused
                    ? `<button type="button" class="btn btn-sm btn-ghost" data-swap-habit="${h.id}">Swap into latest week</button>`
                    : `<button type="button" class="btn btn-sm btn-soft" data-stage-habit="${h.id}">Stage for next week</button>`
                }
              </div>
            </article>`;
        }).join("")}</div>`
      : `<div class="empty-state"><div class="empty-state-art">${A.pressedLeaf}</div><p>No habits match that filter yet.</p></div>`;

    return `
      <div class="pill-row">${catPills}</div>
      <div class="library-toolbar">
        <div class="search-box">
          ${A.icons.search}
          <input type="search" class="search-input" id="lib-search-input" placeholder="Search ${CATEGORY_META[cat].label.toLowerCase()} habits…" value="${esc(state.librarySearch)}" />
        </div>
        <button type="button" class="btn btn-primary" id="open-create-habit">${A.icons.plus}<span>New</span></button>
      </div>
      <div class="pill-row">${filterPills.map((p) => `<button type="button" class="pill-btn ${state.libraryFilter === p.key ? "is-active" : ""}" data-lib-filter="${p.key}">${p.label}</button>`).join("")}</div>
      ${body}`;
  }

  function renderHabitsReview() {
    const latest = getLatestPlan();
    if (!latest) {
      return `<div class="empty-state"><div class="empty-state-art">${A.pressedLeaf}</div><p>Once you start your first week, you can review Keep, Repeat, or Replace choices here.</p></div>`;
    }
    const dates = getDatesInRange(latest.week_start_date, latest.week_end_date);
    const copy = {
      keep: (c) => `Saved to Favourites to revisit anytime — your ${CATEGORY_META[c].label} slot stays free next week.`,
      repeat: () => `Ready to repeat for your next experiment.`,
      replace: (c) => `Preserved in History while opening your ${CATEGORY_META[c].label} slot for something new.`
    };

    const cards = CATEGORY_ORDER.map((cat) => {
      const slot = getSlot(latest.id, cat);
      if (!slot) return "";
      const counts = getCountsForPlanCat(latest, cat);
      const dec = slot.outcome;
      const tiles = dates
        .map((d) => {
          const ci = getCheckIn(d, cat);
          const v = ci ? ci.status : null;
          const dt = parseISO(d);
          const dow = DOW_SHORT_MON[(dt.getDay() + 6) % 7];
          return `<button type="button" class="review-day-cell-btn ${v ? `review-day-cell--${v}` : ""}" data-open-day="${d}">
            <span class="review-day-name">${dow}</span>
            <span class="review-day-date">${dt.getDate()}</span>
            <span class="review-day-state">${v === "done" ? "Done" : v === "partial" ? "A little" : v === "rest" ? "Rest" : "Open"}</span>
          </button>`;
        })
        .join("");

      return `
        <article class="card">
          <div class="habit-card-top">
            ${categoryBadgeHTML(cat)}
            ${latest.plan_type === "transition" ? `<span class="transition-badge">Bridge</span>` : `<span class="section-meta">${formatPlanLabel(latest)}</span>`}
          </div>
          <h3 class="habit-card-title">${esc(slot.title_snapshot)}</h3>
          <div class="review-history-grid" style="grid-template-columns:repeat(${dates.length}, 1fr);">${tiles}</div>
          <p class="review-counts-line">${counts.done} done · ${counts.partial} a little · ${counts.rest} rest · ${counts.open} not recorded</p>
          <div class="decision-row">
            <button type="button" class="decision-btn ${dec === "keep" ? "is-selected--keep" : ""}" data-rev-id="${slot.id}" data-rev-cat="${cat}" data-rev-val="keep">${A.icons.keep}<span>Keep</span><small>Save favourite</small></button>
            <button type="button" class="decision-btn ${dec === "repeat" ? "is-selected--repeat" : ""}" data-rev-id="${slot.id}" data-rev-cat="${cat}" data-rev-val="repeat">${A.icons.repeat}<span>Repeat</span><small>Again</small></button>
            <button type="button" class="decision-btn ${dec === "replace" ? "is-selected--replace" : ""}" data-rev-id="${slot.id}" data-rev-cat="${cat}" data-rev-val="replace">${A.icons.replace}<span>Replace</span><small>Something new</small></button>
          </div>
          ${dec ? `<div class="decision-feedback">${esc(copy[dec](cat))}</div>` : ""}
          <div class="form-group" style="margin:12px 0 0;">
            <input type="text" class="form-input" data-rev-note="${slot.id}" placeholder="Optional note about how this felt…" value="${esc(slot.review_note || "")}" />
          </div>
        </article>`;
    }).join("");

    return `
      <div class="card-stack">${cards}</div>
      <div class="journal-card" style="margin-top:16px;">
        <label class="journal-prompt-label" for="weekly-note-input">Weekly reflection note (optional)</label>
        <textarea class="journal-textarea" id="weekly-note-input" placeholder="What felt easiest or kindest about ${esc(formatPlanLabel(latest))}?">${esc(latest.weekly_note || "")}</textarea>
      </div>
      <div class="commit-bar">
        <p class="commit-bar-text"><strong>Ready for the next week?</strong> Past weeks stay preserved forever in My Progress → History.</p>
        <button type="button" class="btn btn-primary" id="prepare-next-btn"><span>Prepare next week</span>${A.icons.arrowRight}</button>
      </div>`;
  }

  function bindMyHabits() {
    document.querySelectorAll("[data-habits-tab]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.habitsTab = btn.dataset.habitsTab;
        renderApp();
      })
    );
    document.querySelectorAll("[data-choose-filter]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.chooseFilter = btn.dataset.chooseFilter;
        renderApp();
      })
    );
    document.querySelectorAll("[data-accept-cat]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const c = btn.dataset.acceptCat;
        state.acceptedSlots[c] = !state.acceptedSlots[c];
        renderApp();
      })
    );
    document.querySelectorAll("[data-shuffle-cat]").forEach((btn) =>
      btn.addEventListener("click", () => shuffleCategory(btn.dataset.shuffleCat))
    );
    document.getElementById("shuffle-all-btn")?.addEventListener("click", () => {
      const unlocked = CATEGORY_ORDER.filter((c) => !state.acceptedSlots[c]);
      if (!unlocked.length) return showToast("All 3 are accepted — tap one to unlock");
      unlocked.forEach((c, i) => setTimeout(() => shuffleCategory(c), i * 110));
    });
    document.querySelectorAll("[data-browse-cat]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.modal = { type: "browse", category: btn.dataset.browseCat };
        renderModal();
      })
    );
    document.getElementById("create-plan-btn")?.addEventListener("click", async () => {
      const spec = getNextPlanSpec();
      const { food, movement, hydration } = state.stagedSelection;
      if (!food || !movement || !hydration) return showToast("Please pick one habit in each category.");
      if (!navigator.onLine) return showToast("Connect to the internet to start a new weekly plan.");
      try {
        await DB.createWeeklyPlanWithHabits({
          weekStartDate: spec.weekStartDate,
          weekStartDay: spec.weekStartDay,
          foodHabitId: food,
          movementHabitId: movement,
          hydrationHabitId: hydration,
          planType: spec.planType
        });
        await refreshFromCloud();
        state.acceptedSlots = { food: false, movement: false, hydration: false };
        showToast(spec.planType === "transition" ? "Transition bridge started" : "New week started");
        navigate("home");
      } catch (err) {
        showToast(err.message || "Could not start this week.");
      }
    });

    // Library bindings
    document.querySelectorAll("[data-lib-cat]").forEach((btn) =>
      btn.addEventListener("click", () => { state.libraryCategory = btn.dataset.libCat; renderApp(); })
    );
    document.querySelectorAll("[data-lib-filter]").forEach((btn) =>
      btn.addEventListener("click", () => { state.libraryFilter = btn.dataset.libFilter; renderApp(); })
    );
    document.getElementById("lib-search-input")?.addEventListener("input", (e) => {
      const pos = e.target.selectionStart;
      state.librarySearch = e.target.value;
      renderApp();
      const el = document.getElementById("lib-search-input");
      if (el) { el.focus(); el.setSelectionRange(pos, pos); }
    });
    document.getElementById("open-create-habit")?.addEventListener("click", () => {
      state.modal = { type: "create" };
      renderModal();
    });
    document.querySelectorAll("[data-fav-id]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const h = getHabitById(btn.dataset.favId);
        if (!h) return;
        h.is_favourite = !h.is_favourite;
        renderApp();
        await queueAndSync(`habit::${h.id}`, "user_habit_update", { habitId: h.id, patch: { is_favourite: h.is_favourite } });
      })
    );
    document.querySelectorAll("[data-pause-id]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const h = getHabitById(btn.dataset.pauseId);
        if (!h) return;
        h.is_paused = !h.is_paused;
        renderApp();
        await queueAndSync(`habit::${h.id}`, "user_habit_update", { habitId: h.id, patch: { is_paused: h.is_paused } });
      })
    );
    document.querySelectorAll("[data-edit-habit]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.modal = { type: "editHabit", habitId: btn.dataset.editHabit };
        renderModal();
      })
    );
    document.querySelectorAll("[data-stage-habit]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const h = getHabitById(btn.dataset.stageHabit);
        if (!h) return;
        state.stagedSelection[h.category] = h.id;
        state.acceptedSlots[h.category] = true;
        showToast(`Staged for next week's ${CATEGORY_META[h.category].label}`);
      })
    );
    document.querySelectorAll("[data-swap-habit]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const h = getHabitById(btn.dataset.swapHabit);
        const latest = getLatestPlan();
        if (!h || !latest) return;
        if (!navigator.onLine) return showToast("Reconnect to swap a weekly habit.");
        try {
          await DB.replaceWeeklyHabit(latest.id, h.category, h.id);
          await refreshFromCloud();
          renderApp();
          showToast(`Updated ${CATEGORY_META[h.category].label} for ${formatPlanLabel(latest)}`);
        } catch (err) {
          showToast(err.message || "Could not swap habit.");
        }
      })
    );

    // Review bindings
    document.querySelectorAll("[data-open-day]").forEach((btn) =>
      btn.addEventListener("click", () => navigate("day", { date: btn.dataset.openDay }))
    );
    document.querySelectorAll("[data-rev-id]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const wh = state.weeklyHabits.find((w) => w.id === btn.dataset.revId);
        if (!wh) return;
        const val = btn.dataset.revVal;
        wh.outcome = wh.outcome === val ? null : val;
        if (wh.outcome === "keep" && wh.habit_id) {
          const h = getHabitById(wh.habit_id);
          if (h && !h.is_favourite) {
            h.is_favourite = true;
            await queueAndSync(`habit::${h.id}`, "user_habit_update", { habitId: h.id, patch: { is_favourite: true } });
          }
        }
        renderApp();
        await queueAndSync(`whrev::${wh.id}`, "weekly_habit_review_update", {
          weeklyHabitId: wh.id,
          outcome: wh.outcome,
          reviewNote: wh.review_note || ""
        });
      })
    );
    document.querySelectorAll("[data-rev-note]").forEach((input) =>
      input.addEventListener("input", () => {
        const wh = state.weeklyHabits.find((w) => w.id === input.dataset.revNote);
        if (!wh) return;
        wh.review_note = input.value;
        clearTimeout(reviewTimers[wh.id]);
        reviewTimers[wh.id] = setTimeout(() => {
          queueAndSync(`whrev::${wh.id}`, "weekly_habit_review_update", {
            weeklyHabitId: wh.id,
            outcome: wh.outcome,
            reviewNote: wh.review_note
          });
        }, 700);
      })
    );
    document.getElementById("weekly-note-input")?.addEventListener("input", (e) => {
      const latest = getLatestPlan();
      if (!latest) return;
      latest.weekly_note = e.target.value;
      clearTimeout(weeklyNoteDebounce);
      weeklyNoteDebounce = setTimeout(() => {
        queueAndSync(`wnote::${latest.id}`, "weekly_note_update", {
          planId: latest.id,
          weeklyNote: latest.weekly_note
        });
      }, 700);
    });
    document.getElementById("prepare-next-btn")?.addEventListener("click", () => {
      const latest = getLatestPlan();
      if (latest) {
        CATEGORY_ORDER.forEach((cat) => {
          const slot = getSlot(latest.id, cat);
          if (!slot) return;
          if (slot.outcome === "repeat" && slot.habit_id) {
            state.stagedSelection[cat] = slot.habit_id;
            state.acceptedSlots[cat] = true;
          } else {
            const pool = state.habits.filter((h) => h.category === cat && !h.is_paused && h.id !== slot.habit_id);
            if (pool.length) state.stagedSelection[cat] = pool[Math.floor(Math.random() * pool.length)].id;
            state.acceptedSlots[cat] = false;
          }
        });
      }
      state.habitsTab = "choose";
      renderApp();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  /* ============================================================
     Screen 4: My Progress (Weekly | Daily | Monthly | History)
     ============================================================ */
  function renderDayDetailCard(iso) {
    const plan = getPlanForDate(iso);
    const ref = getReflection(iso);
    const rows = CATEGORY_ORDER.map((cat) => {
      const slot = plan ? getSlot(plan.id, cat) : null;
      const ci = getCheckIn(iso, cat);
      return `
        <div class="detail-habit-row">
          <div class="detail-habit-info">
            <span class="cat-icon-circle cat-icon-circle--${cat}">${A.icons[cat]}</span>
            <div>
              <div class="detail-habit-name">${esc(slot ? slot.title_snapshot : "No plan for this date")}</div>
              <div class="detail-habit-cat">${CATEGORY_META[cat].label}</div>
            </div>
          </div>
          ${statusChipHTML(ci ? ci.status : null)}
        </div>`;
    }).join("");

    return `
      <div class="day-detail-card">
        <div class="day-detail-head">
          <div>
            <h3 class="day-detail-date">${formatLongDate(iso)}</h3>
            <span class="day-detail-week">${plan ? `Week ${formatPlanLabel(plan)}` : "No weekly plan on this date"}</span>
          </div>
          <button type="button" class="btn btn-soft btn-sm" data-edit-in-day="${iso}">${A.icons.edit}<span>Edit in My Day</span></button>
        </div>
        <div class="detail-habit-list">${rows}</div>
        <div class="detail-journal-box">
          <div class="detail-journal-label">Reflection &amp; Journal</div>
          <p class="detail-journal-text">${ref && ref.note.trim() ? `“${esc(ref.note)}”` : "No reflection written for this day — always optional."}</p>
        </div>
      </div>`;
  }

  function renderMyProgress() {
    const tabs = [
      { key: "weekly", label: "Weekly" },
      { key: "daily", label: "Daily" },
      { key: "monthly", label: "Monthly" },
      { key: "history", label: "History" }
    ];
    let inner = "";
    if (state.progressTab === "weekly") inner = renderProgressWeekly();
    if (state.progressTab === "daily") inner = renderProgressDaily();
    if (state.progressTab === "monthly") inner = renderProgressMonthly();
    if (state.progressTab === "history") inner = renderProgressHistory();

    return `
      <section class="screen">
        <div class="screen-hero">
          <div class="hero-sprig">${A.cornerSprig}</div>
          <div class="hero-content">
            <span class="eyebrow">Gentle look back</span>
            <h1 class="screen-title">My Progress</h1>
            <p class="screen-subtitle">Notice your rhythm across days, weeks, and months — no streaks, scores, or missed-day warnings.</p>
          </div>
        </div>
        <div class="segmented segmented--four">
          ${tabs.map((t) => `<button type="button" class="segmented-btn ${state.progressTab === t.key ? "is-active" : ""}" data-prog-tab="${t.key}">${t.label}</button>`).join("")}
        </div>
        ${inner}
      </section>`;
  }

  function renderProgressWeekly() {
    if (!state.weeklyPlans.length) {
      return `<div class="empty-state"><div class="empty-state-art">${A.pressedLeaf}</div><p>Start your first week in My Habits to see your calm weekly overview here.</p></div>`;
    }
    const idx = Math.max(0, state.weeklyPlans.findIndex((p) => p.id === state.progressWeekId));
    const plan = state.weeklyPlans[idx] || getLatestPlan();
    const dates = getDatesInRange(plan.week_start_date, plan.week_end_date);
    const totals = CATEGORY_ORDER.reduce((a, c) => {
      const k = getCountsForPlanCat(plan, c);
      return { done: a.done + k.done, partial: a.partial + k.partial, rest: a.rest + k.rest, open: a.open + k.open };
    }, { done: 0, partial: 0, rest: 0, open: 0 });

    const cards = CATEGORY_ORDER.map((cat) => {
      const slot = getSlot(plan.id, cat);
      if (!slot) return "";
      const c = getCountsForPlanCat(plan, cat);
      const tiles = dates.map((d) => {
        const ci = getCheckIn(d, cat);
        const v = ci ? ci.status : null;
        const dt = parseISO(d);
        return `<button type="button" class="review-day-cell-btn ${v ? `review-day-cell--${v}` : ""}" data-edit-in-day="${d}">
          <span class="review-day-name">${DOW_SHORT_MON[(dt.getDay() + 6) % 7]}</span>
          <span class="review-day-date">${dt.getDate()}</span>
          <span class="review-day-state">${v === "done" ? "Done" : v === "partial" ? "A little" : v === "rest" ? "Rest" : "Open"}</span>
        </button>`;
      }).join("");
      return `
        <article class="card">
          <div class="habit-card-top">${categoryBadgeHTML(cat)}<span class="section-meta">${c.recorded} of ${c.total} recorded</span></div>
          <h3 class="habit-card-title">${esc(slot.title_snapshot)}</h3>
          <div class="proportion-bar">
            ${c.done ? `<span class="prop-seg prop-seg--done" style="flex:${c.done}"></span>` : ""}
            ${c.partial ? `<span class="prop-seg prop-seg--partial" style="flex:${c.partial}"></span>` : ""}
            ${c.rest ? `<span class="prop-seg prop-seg--rest" style="flex:${c.rest}"></span>` : ""}
            ${c.open ? `<span class="prop-seg prop-seg--open" style="flex:${c.open}"></span>` : ""}
          </div>
          <div class="stat-legend-row" style="margin-bottom:12px;">
            <span class="stat-legend-item"><span class="legend-swatch legend-swatch--done"></span>${c.done} Done</span>
            <span class="stat-legend-item"><span class="legend-swatch legend-swatch--partial"></span>${c.partial} A Little</span>
            <span class="stat-legend-item"><span class="legend-swatch legend-swatch--rest"></span>${c.rest} Rest</span>
            <span class="stat-legend-item"><span class="legend-swatch legend-swatch--open"></span>${c.open} Not recorded</span>
          </div>
          <div class="review-history-grid" style="grid-template-columns:repeat(${dates.length}, 1fr);margin:6px 0 0;">${tiles}</div>
        </article>`;
    }).join("");

    return `
      <div class="stepper-bar">
        <button type="button" class="stepper-arrow" id="prog-week-prev" ${idx <= 0 ? "disabled" : ""}>${A.icons.chevronLeft}</button>
        <div class="stepper-center">
          <div class="stepper-title">${esc(formatPlanLabel(plan))}</div>
          <div class="stepper-sub">${plan.plan_type === "transition" ? "Transition bridge" : `${dates.length}-day week`} · Tap a day to edit</div>
        </div>
        <button type="button" class="stepper-arrow" id="prog-week-next" ${idx >= state.weeklyPlans.length - 1 ? "disabled" : ""}>${A.icons.chevronRight}</button>
      </div>
      <div class="review-summary">
        <div class="cat-icon-circle cat-icon-circle--movement">${A.icons.spark}</div>
        <div>
          <h2 class="review-summary-title">${totals.done + totals.partial + totals.rest} recorded moments</h2>
          <p class="review-summary-text">${totals.done} done · ${totals.partial} a little · ${totals.rest} rest · ${totals.open} not recorded</p>
        </div>
      </div>
      <div class="card-stack">${cards}</div>`;
  }

  function renderProgressDaily() {
    const dateSet = new Set([getLocalTodayISO()]);
    state.checkIns.forEach((c) => dateSet.add(c.entry_date));
    state.reflections.forEach((r) => { if ((r.note || "").trim()) dateSet.add(r.entry_date); });
    if (state.weeklyPlans.length) {
      const start = state.weeklyPlans[0].week_start_date;
      let cur = getLocalTodayISO();
      let g = 0;
      while (cur >= start && g < 120) { dateSet.add(cur); cur = addDays(cur, -1); g++; }
    }
    const allDates = [...dateSet].sort().reverse();
    const visible = allDates.filter((d) => {
      const hasCi = CATEGORY_ORDER.some((c) => Boolean(getCheckIn(d, c)));
      const hasNote = Boolean(getReflection(d)?.note?.trim());
      if (state.progressDailyFilter === "recorded") return hasCi;
      if (state.progressDailyFilter === "notes") return hasNote;
      return true;
    });
    const listHTML = visible.map((d) => {
      const ref = getReflection(d);
      const hasCi = CATEGORY_ORDER.some((c) => Boolean(getCheckIn(d, c)));
      const dots = CATEGORY_ORDER.map((c) => {
        const ci = getCheckIn(d, c);
        return `<span class="history-dot ${ci ? `history-dot--${ci.status}` : ""}"></span>`;
      }).join("");
      return `<button type="button" class="history-day-row ${state.progressDailySelected === d ? "is-selected" : ""}" data-daily-pick="${d}">
        <div class="history-day-left">
          <div class="history-day-title"><span>${formatLongDate(d)}</span>${ref?.note?.trim() ? `<span class="note-indicator">${A.icons.note}</span>` : ""}</div>
          <div class="history-day-sub">${esc(ref?.note?.trim() || (hasCi ? "Check-ins recorded" : "Not recorded"))}</div>
        </div>
        <div class="history-day-dots">${dots}</div>
      </button>`;
    }).join("");

    return `
      <div class="pill-row">
        <button type="button" class="pill-btn ${state.progressDailyFilter === "all" ? "is-active" : ""}" data-daily-filter="all">All dates</button>
        <button type="button" class="pill-btn ${state.progressDailyFilter === "recorded" ? "is-active" : ""}" data-daily-filter="recorded">With check-ins</button>
        <button type="button" class="pill-btn ${state.progressDailyFilter === "notes" ? "is-active" : ""}" data-daily-filter="notes">With notes</button>
      </div>
      ${renderDayDetailCard(state.progressDailySelected || getLocalTodayISO())}
      <div class="section-label"><h2>Previous Days</h2></div>
      <div class="card-stack">${listHTML || `<div class="empty-state"><p>No matching days yet.</p></div>`}</div>`;
  }

  function renderProgressMonthly() {
    const { year, month } = state.progressMonth;
    const first = new Date(year, month, 1);
    const days = new Date(year, month + 1, 0).getDate();
    const weekStart = state.preferences.week_start_day;
    const dowHeaders = weekStart === "sunday" ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] : DOW_SHORT_MON;
    const offset = weekStart === "sunday" ? first.getDay() : (first.getDay() + 6) % 7;
    const today = getLocalTodayISO();
    let mDone = 0, mPart = 0, mRest = 0, mNotes = 0;
    const cells = [];
    for (let i = 0; i < offset; i++) cells.push(`<div class="cal-cell is-empty"></div>`);
    for (let d = 1; d <= days; d++) {
      const iso = toISO(new Date(year, month, d));
      const dots = CATEGORY_ORDER.map((c) => {
        const ci = getCheckIn(iso, c);
        if (ci?.status === "done") mDone++;
        if (ci?.status === "partial") mPart++;
        if (ci?.status === "rest") mRest++;
        return `<span class="cal-dot ${ci ? `cal-dot--${ci.status}` : ""}"></span>`;
      }).join("");
      const hasNote = Boolean(getReflection(iso)?.note?.trim());
      if (hasNote) mNotes++;
      cells.push(`<button type="button" class="cal-cell ${iso === today ? "is-today" : ""} ${iso === state.progressMonthSelected ? "is-selected" : ""} ${iso > today ? "is-future" : ""}" data-cal-date="${iso}">
        ${hasNote ? `<span class="cal-note-pin"></span>` : ""}
        <span class="cal-num">${d}</span>
        <span class="cal-dots">${dots}</span>
      </button>`);
    }

    return `
      <div class="stepper-bar">
        <button type="button" class="stepper-arrow" id="month-prev-btn">${A.icons.chevronLeft}</button>
        <div class="stepper-center">
          <div class="stepper-title">${MONTH_NAMES[month]} ${year}</div>
          <div class="stepper-sub">${mDone} done · ${mPart} a little · ${mRest} rest · ${mNotes} note${mNotes === 1 ? "" : "s"}</div>
        </div>
        <button type="button" class="stepper-arrow" id="month-next-btn">${A.icons.chevronRight}</button>
      </div>
      <div class="card calendar-card" style="margin-bottom:16px;">
        <div class="calendar-dow-row">${dowHeaders.map((w) => `<span class="calendar-dow">${w}</span>`).join("")}</div>
        <div class="calendar-grid">${cells.join("")}</div>
        <div class="calendar-legend">
          <span class="stat-legend-item"><span class="legend-swatch legend-swatch--done"></span>Done</span>
          <span class="stat-legend-item"><span class="legend-swatch legend-swatch--partial"></span>A Little</span>
          <span class="stat-legend-item"><span class="legend-swatch legend-swatch--rest"></span>Rest</span>
          <span class="stat-legend-item"><span class="legend-swatch legend-swatch--open"></span>Not recorded</span>
        </div>
      </div>
      ${renderDayDetailCard(state.progressMonthSelected || today)}`;
  }

  function renderProgressHistory() {
    if (!state.weeklyPlans.length) {
      return `<div class="empty-state"><div class="empty-state-art">${A.pressedLeaf}</div><p>Past weeks and their outcomes will appear safely preserved here.</p></div>`;
    }
    const labels = {
      keep: { label: "Kept as Favourite", icon: "keep" },
      repeat: { label: "Repeated", icon: "repeat" },
      replace: { label: "Replaced", icon: "replace" }
    };
    const cards = [...state.weeklyPlans].reverse().map((plan) => {
      const items = CATEGORY_ORDER.map((cat) => {
        const slot = getSlot(plan.id, cat);
        if (!slot) return "";
        const c = getCountsForPlanCat(plan, cat);
        const pill = slot.outcome
          ? `<span class="outcome-pill outcome-pill--${slot.outcome}">${A.icons[labels[slot.outcome].icon]}<span>${labels[slot.outcome].label}</span></span>`
          : `<span class="outcome-pill outcome-pill--active">${plan.id === getLatestPlan()?.id ? "Latest" : "No review note"}</span>`;
        return `<div class="history-week-item">
          <div class="history-week-item-head">${categoryBadgeHTML(cat)}${pill}</div>
          <h4 class="history-week-item-title">${esc(slot.title_snapshot)}</h4>
          <p class="history-week-item-meta">${c.done} done · ${c.partial} a little · ${c.rest} rest · ${c.open} not recorded</p>
          ${slot.review_note ? `<p class="history-week-item-note">“${esc(slot.review_note)}”</p>` : ""}
        </div>`;
      }).join("");
      return `<article class="card">
        <div class="habit-card-top" style="margin-bottom:10px;">
          <div>
            <h3 class="habit-card-title" style="margin:0;">${esc(formatPlanLabel(plan))}</h3>
            <span class="section-meta">${plan.plan_type === "transition" ? "Transition bridge" : "7-day week"}</span>
          </div>
          <button type="button" class="btn btn-soft btn-sm" data-view-week="${plan.id}">Open week</button>
        </div>
        <div class="card-stack" style="gap:9px;">${items}</div>
        ${plan.weekly_note ? `<p class="history-week-item-note" style="margin-top:10px;">Weekly reflection: “${esc(plan.weekly_note)}”</p>` : ""}
      </article>`;
    }).join("");
    return `<div class="card-stack">${cards}</div>`;
  }

  function bindMyProgress() {
    document.querySelectorAll("[data-prog-tab]").forEach((btn) =>
      btn.addEventListener("click", () => { state.progressTab = btn.dataset.progTab; renderApp(); })
    );
    document.querySelectorAll("[data-edit-in-day]").forEach((btn) =>
      btn.addEventListener("click", () => navigate("day", { date: btn.dataset.editInDay }))
    );
    document.getElementById("prog-week-prev")?.addEventListener("click", () => {
      const i = state.weeklyPlans.findIndex((p) => p.id === state.progressWeekId);
      if (i > 0) { state.progressWeekId = state.weeklyPlans[i - 1].id; renderApp(); }
    });
    document.getElementById("prog-week-next")?.addEventListener("click", () => {
      const i = state.weeklyPlans.findIndex((p) => p.id === state.progressWeekId);
      if (i < state.weeklyPlans.length - 1) { state.progressWeekId = state.weeklyPlans[i + 1].id; renderApp(); }
    });
    document.querySelectorAll("[data-daily-filter]").forEach((btn) =>
      btn.addEventListener("click", () => { state.progressDailyFilter = btn.dataset.dailyFilter; renderApp(); })
    );
    document.querySelectorAll("[data-daily-pick]").forEach((btn) =>
      btn.addEventListener("click", () => { state.progressDailySelected = btn.dataset.dailyPick; renderApp(); })
    );
    document.getElementById("month-prev-btn")?.addEventListener("click", () => {
      let { year, month } = state.progressMonth;
      month--; if (month < 0) { month = 11; year--; }
      state.progressMonth = { year, month };
      state.progressMonthSelected = toISO(new Date(year, month, 1));
      renderApp();
    });
    document.getElementById("month-next-btn")?.addEventListener("click", () => {
      let { year, month } = state.progressMonth;
      month++; if (month > 11) { month = 0; year++; }
      state.progressMonth = { year, month };
      state.progressMonthSelected = toISO(new Date(year, month, 1));
      renderApp();
    });
    document.querySelectorAll("[data-cal-date]").forEach((btn) =>
      btn.addEventListener("click", () => { state.progressMonthSelected = btn.dataset.calDate; renderApp(); })
    );
    document.querySelectorAll("[data-view-week]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.progressWeekId = btn.dataset.viewWeek;
        state.progressTab = "weekly";
        renderApp();
        window.scrollTo({ top: 0, behavior: "smooth" });
      })
    );
  }

  /* ============================================================
     Modals: Settings & Data, Sign-Out Warning, Restore Preview,
     Browse Category, Create & Edit Personal Habit
     ============================================================ */
  function closeModal() { state.modal = null; renderModal(); }

  function renderModal() {
    const root = document.getElementById("modal-root");
    if (!state.modal) { root.innerHTML = ""; return; }
    let title = "", body = "";

    if (state.modal.type === "browse") {
      const cat = state.modal.category;
      title = `Browse ${CATEGORY_META[cat].fullLabel}`;
      const list = state.habits.filter((h) => h.category === cat && !h.is_paused);
      body = `<div class="card-stack">${list.map((h) => {
        const sel = state.stagedSelection[cat] === h.id;
        return `<button type="button" class="card lib-card" style="text-align:left;width:100%;${sel ? "border-color:var(--sage);background:var(--sage-mist);" : ""}" data-pick-habit="${h.id}" data-pick-cat="${cat}">
          <div class="lib-card-row"><div><div class="lib-card-title">${esc(h.title)}</div><div class="lib-card-tip">${esc(h.tip)}</div><span class="meta-chip meta-chip--effort">${esc(h.effort)}</span></div>${sel ? `<span class="accepted-tag">${A.icons.check}</span>` : ""}</div>
        </button>`;
      }).join("")}</div>`;
    } else if (state.modal.type === "create") {
      title = "Create Personal Habit";
      body = `<form id="create-habit-form">
        <div class="form-group"><label class="form-label" for="new-cat">Category</label>
          <select id="new-cat" class="form-select">
            <option value="food" ${state.libraryCategory === "food" ? "selected" : ""}>Food &amp; Nutrition</option>
            <option value="movement" ${state.libraryCategory === "movement" ? "selected" : ""}>Movement</option>
            <option value="hydration" ${state.libraryCategory === "hydration" ? "selected" : ""}>Hydration</option>
          </select></div>
        <div class="form-group"><label class="form-label" for="new-title">Habit name</label><input id="new-title" class="form-input" required placeholder="A small, realistic action…" /></div>
        <div class="form-group"><label class="form-label" for="new-tip">Gentle tip (optional)</label><textarea id="new-tip" class="form-textarea" placeholder="One tiny cue that makes it easy…"></textarea></div>
        <div class="form-group"><label class="form-label" for="new-effort">Effort</label>
          <select id="new-effort" class="form-select"><option value="Tiny">Tiny</option><option value="Gentle" selected>Gentle</option><option value="Steady">Steady</option></select></div>
        <button type="submit" class="btn btn-primary btn-block">Add to Library</button>
      </form>`;
    } else if (state.modal.type === "editHabit") {
      const h = getHabitById(state.modal.habitId);
      title = "Edit Habit";
      body = `<form id="edit-habit-form" data-habit-id="${h.id}">
        <div class="form-group"><label class="form-label" for="edit-title">Habit name</label><input id="edit-title" class="form-input" required value="${esc(h.title)}" /></div>
        <div class="form-group"><label class="form-label" for="edit-tip">Gentle tip</label><textarea id="edit-tip" class="form-textarea">${esc(h.tip || "")}</textarea></div>
        <div class="form-group"><label class="form-label" for="edit-effort">Effort</label>
          <select id="edit-effort" class="form-select">
            <option value="Tiny" ${h.effort === "Tiny" ? "selected" : ""}>Tiny</option>
            <option value="Gentle" ${h.effort === "Gentle" ? "selected" : ""}>Gentle</option>
            <option value="Steady" ${h.effort === "Steady" ? "selected" : ""}>Steady</option>
          </select></div>
        <button type="submit" class="btn btn-primary btn-block">Save changes</button>
        ${h.is_custom ? `<button type="button" class="btn btn-danger-soft btn-block" id="delete-habit-btn" data-habit-id="${h.id}" style="margin-top:10px;">${A.icons.trash}<span>Delete personal habit</span></button>` : ""}
      </form>
      <p class="proto-notice">Past weekly snapshots stay untouched even if you edit or delete a habit here.</p>`;
    } else if (state.modal.type === "settings") {
      const prefs = state.preferences;
      const otherDay = prefs.week_start_day === "monday" ? "sunday" : "monday";
      title = "Settings & Data";
      body = `
        <div class="settings-section">
          <h3>Account &amp; Sync</h3>
          <p>Signed in as <strong>${esc(state.user?.email || "")}</strong></p>
          <div class="settings-row">
            <button type="button" class="btn btn-soft btn-sm" id="sync-now-btn">${A.icons.cloud}<span>Sync now${state.pendingCount ? ` (${state.pendingCount})` : ""}</span></button>
            <button type="button" class="btn btn-ghost btn-sm" id="sign-out-btn">${A.icons.signOut}<span>Sign out</span></button>
          </div>
        </div>

        <div class="settings-section">
          <h3>Week Start Day</h3>
          <p>Currently starting on <strong>${prefs.week_start_day === "monday" ? "Monday" : "Sunday"}</strong>. Changing takes effect gently after your current week finishes, with no skipped or overlapping days.</p>
          ${
            prefs.pending_week_start_day
              ? `<div class="warning-banner" style="margin-bottom:10px;">
                  ${A.icons.calendar}
                  <span>Switch to <strong>${prefs.pending_week_start_day}</strong> scheduled — effective <strong>${formatLongDate(prefs.week_start_effective_date)}</strong>.</span>
                </div>
                <button type="button" class="btn btn-soft btn-sm" id="cancel-switch-btn">Cancel pending switch</button>`
              : `<button type="button" class="btn btn-ghost btn-sm" id="switch-week-day-btn">Switch to ${otherDay === "monday" ? "Monday" : "Sunday"}-start weeks</button>`
          }
        </div>

        <div class="settings-section">
          <h3>Local Timezone</h3>
          <p>Saved timezone: <strong>${esc(prefs.timezone || "Not set yet")}</strong></p>
          <button type="button" class="btn btn-soft btn-sm" id="detect-tz-btn">${A.icons.globe}<span>Update from this device</span></button>
        </div>

        <div class="settings-section">
          <h3>Backups &amp; Export</h3>
          <p>${prefs.last_backup_at ? `Last backup: ${esc(prefs.last_backup_at.slice(0, 10))}` : "No backup downloaded yet."} Save a private copy regularly — Supabase Free does not include automatic database backups.</p>
          <div class="settings-row">
            <button type="button" class="btn btn-primary btn-sm" id="export-json-btn">${A.icons.download}<span>Backup (.json)</span></button>
            <button type="button" class="btn btn-soft btn-sm" id="export-md-btn">${A.icons.fileText}<span>Journal (.md)</span></button>
            <label class="btn btn-ghost btn-sm" style="cursor:pointer;">
              ${A.icons.upload}<span>Restore (.json)</span>
              <input type="file" accept=".json,application/json" class="file-input-hidden" id="restore-file-input" />
            </label>
          </div>
        </div>

        <div class="settings-section">
          <h3>Install on Your Phone</h3>
          <p style="margin-bottom:4px;"><strong>iPhone Safari:</strong> Tap <em>Share → Add to Home Screen</em>.</p>
          <p style="margin-bottom:0;"><strong>Android Chrome:</strong> Tap the menu <em>⋮ → Install app</em> or <em>Add to Home screen</em>.</p>
        </div>
        <p style="text-align:center;font-size:0.8rem;color:var(--ink-muted);margin:6px 0 0;"><a href="./privacy.html" style="color:var(--olive);">Privacy Policy</a></p>`;
    } else if (state.modal.type === "signOutWarn") {
      title = "Unsynchronised changes";
      body = `
        <div class="warning-banner">
          ${A.icons.alert}
          <span>You have <strong>${state.pendingCount}</strong> change${state.pendingCount === 1 ? "" : "s"} still waiting to sync to your account. Signing out now will remove unsent changes from this device.</span>
        </div>
        <div class="settings-row" style="justify-content:flex-end;">
          <button type="button" class="btn btn-primary" id="try-sync-before-out">Try syncing first</button>
          <button type="button" class="btn btn-danger-soft" id="confirm-sign-out">Sign out anyway</button>
        </div>`;
    } else if (state.modal.type === "restorePreview") {
      const s = state.modal.analysis.summary;
      title = "Preview Backup Restore";
      body = `
        <p style="margin-top:0;color:var(--ink-soft);font-size:0.9rem;">Backup exported: <strong>${esc(String(s.exportedAt).slice(0, 10))}</strong></p>
        <div class="settings-section">
          <ul style="margin:0;padding-left:18px;font-size:0.88rem;color:var(--ink-soft);line-height:1.7;">
            <li>Habits: <strong>${s.totalHabits}</strong> (${s.newHabits} new)</li>
            <li>Weekly plans: <strong>${s.totalPlans}</strong> (${s.newPlans} new)</li>
            <li>Daily check-ins: <strong>${s.totalCheckIns}</strong> (${s.newCheckIns} new)</li>
            <li>Reflections: <strong>${s.totalReflections}</strong> (${s.newReflections} new)</li>
          </ul>
        </div>
        ${
          s.newerConflicts > 0
            ? `<div class="warning-banner">${A.icons.alert}<span><strong>${s.newerConflicts}</strong> existing record${s.newerConflicts === 1 ? " is" : "s are"} newer in your account than in this backup. Nothing will be overwritten silently.</span></div>`
            : `<p style="font-size:0.85rem;color:var(--sage-deep);margin:0 0 12px;">No newer cloud conflicts detected. Duplicates are prevented automatically.</p>`
        }
        <div class="card-stack" style="gap:9px;">
          <button type="button" class="btn btn-primary btn-block" id="restore-skip-newer">${s.newerConflicts > 0 ? "Restore & keep newer cloud records" : "Restore backup safely"}</button>
          ${s.newerConflicts > 0 ? `<button type="button" class="btn btn-danger-soft btn-block" id="restore-overwrite">Replace conflicting records with backup</button>` : ""}
        </div>`;
    }

    root.innerHTML = `<div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h2 class="sheet-title">${esc(title)}</h2>
          <button type="button" class="sheet-close" id="modal-close-btn" aria-label="Close">${A.icons.close}</button>
        </div>
        <div class="sheet-body">${body}</div>
      </div>
    </div>`;

    document.getElementById("modal-close-btn")?.addEventListener("click", closeModal);
    document.getElementById("modal-backdrop")?.addEventListener("click", (e) => { if (e.target.id === "modal-backdrop") closeModal(); });

    document.querySelectorAll("[data-pick-habit]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.stagedSelection[btn.dataset.pickCat] = btn.dataset.pickHabit;
        state.acceptedSlots[btn.dataset.pickCat] = true;
        closeModal();
        renderApp();
      })
    );

    document.getElementById("create-habit-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!navigator.onLine) return showToast("Reconnect to add a personal habit.");
      try {
        const created = await DB.createUserHabit(state.user.id, {
          category: document.getElementById("new-cat").value,
          title: document.getElementById("new-title").value.trim(),
          tip: document.getElementById("new-tip").value.trim(),
          effort: document.getElementById("new-effort").value
        });
        state.habits.unshift(created);
        state.libraryCategory = created.category;
        await persistSnapshot();
        closeModal();
        renderApp();
        showToast("Personal habit added");
      } catch (err) {
        showToast(err.message || "Could not create habit.");
      }
    });

    document.getElementById("edit-habit-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = e.target.dataset.habitId;
      const h = getHabitById(id);
      if (!h) return;
      const patch = {
        title: document.getElementById("edit-title").value.trim(),
        tip: document.getElementById("edit-tip").value.trim(),
        effort: document.getElementById("edit-effort").value
      };
      Object.assign(h, patch);
      closeModal();
      renderApp();
      await queueAndSync(`habit::${id}`, "user_habit_update", { habitId: id, patch });
      showToast("Habit updated");
    });

    document.getElementById("delete-habit-btn")?.addEventListener("click", async (e) => {
      const id = e.currentTarget.dataset.habitId;
      if (!navigator.onLine) return showToast("Reconnect to delete a habit.");
      if (!confirm("Delete this personal habit from your library? Past weekly records will stay safe.")) return;
      try {
        await DB.deleteUserHabit(state.user.id, id);
        state.habits = state.habits.filter((h) => h.id !== id);
        await persistSnapshot();
        closeModal();
        renderApp();
        showToast("Personal habit deleted");
      } catch (err) {
        showToast(err.message || "Could not delete habit.");
      }
    });

    // Settings handlers
    document.getElementById("sync-now-btn")?.addEventListener("click", async () => {
      await syncPendingOps();
      await refreshFromCloud();
      renderApp();
      renderModal();
      showToast(state.pendingCount ? `${state.pendingCount} still waiting to sync` : "Everything is synced");
    });
    document.getElementById("sign-out-btn")?.addEventListener("click", async () => {
      await flushReflectionDraftNow();
      if (state.pendingCount > 0) {
        state.modal = { type: "signOutWarn" };
        renderModal();
        return;
      }
      await performSignOut();
    });
    document.getElementById("try-sync-before-out")?.addEventListener("click", async () => {
      await syncPendingOps();
      if (state.pendingCount === 0) {
        await performSignOut();
      } else {
        showToast(`${state.pendingCount} still waiting — check your connection`);
      }
    });
    document.getElementById("confirm-sign-out")?.addEventListener("click", () => performSignOut());

    document.getElementById("switch-week-day-btn")?.addEventListener("click", async () => {
      if (!navigator.onLine) return showToast("Reconnect to change week-start day.");
      const target = state.preferences.week_start_day === "monday" ? "sunday" : "monday";
      try {
        const res = await DB.requestWeekStartChange(target);
        await refreshFromCloud();
        renderApp();
        renderModal();
        showToast(
          res.status === "applied_immediately"
            ? `Weeks now start on ${target}`
            : `Switch to ${target} scheduled for ${formatShortDate(res.effective_date)}`
        );
      } catch (err) {
        showToast(err.message || "Could not schedule change.");
      }
    });
    document.getElementById("cancel-switch-btn")?.addEventListener("click", async () => {
      if (!navigator.onLine) return showToast("Reconnect to cancel pending switch.");
      try {
        await DB.cancelWeekStartChange();
        await refreshFromCloud();
        renderApp();
        renderModal();
        showToast("Pending week-start change cancelled");
      } catch (err) {
        showToast(err.message || "Could not cancel pending switch.");
      }
    });
    document.getElementById("detect-tz-btn")?.addEventListener("click", async () => {
      const tz = DB.detectBrowserTimezone();
      if (!tz) return showToast("Could not detect timezone on this browser.");
      try {
        state.preferences = await DB.updateTimezone(state.user.id, tz);
        await persistSnapshot();
        renderModal();
        showToast(`Timezone updated to ${tz}`);
      } catch (err) {
        showToast(err.message || "Could not update timezone.");
      }
    });
    document.getElementById("export-json-btn")?.addEventListener("click", async () => {
      const ts = BACKUP.downloadJSONBackup(state);
      showToast("Backup downloaded");
      if (navigator.onLine) {
        try {
          state.preferences = await DB.markBackupTimestamp(state.user.id, ts);
          renderModal();
        } catch { /* non-fatal */ }
      }
    });
    document.getElementById("export-md-btn")?.addEventListener("click", () => {
      BACKUP.downloadMarkdownJournal(state);
      showToast("Markdown journal downloaded");
    });
    document.getElementById("restore-file-input")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const analysis = BACKUP.analyzeBackup(text, state);
        state.modal = { type: "restorePreview", analysis };
        renderModal();
      } catch (err) {
        showToast(err.message || "Could not read backup file.");
      }
    });
    document.getElementById("restore-skip-newer")?.addEventListener("click", () => runRestore("skip-newer"));
    document.getElementById("restore-overwrite")?.addEventListener("click", () => runRestore("overwrite"));
  }

  async function runRestore(mode) {
    if (!navigator.onLine) return showToast("Reconnect to restore a backup.");
    try {
      const stats = await BACKUP.applyRestore(state.user.id, state.modal.analysis.backup, state, mode);
      await refreshFromCloud();
      closeModal();
      renderApp();
      showToast(`Restored ${stats.checkInsRestored} check-ins, ${stats.reflectionsRestored} notes${stats.skipped ? ` (${stats.skipped} kept newer)` : ""}`);
    } catch (err) {
      showToast(err.message || "Restore stopped — please check backup file.");
    }
  }

  async function performSignOut() {
    try {
      if (state.user) await OFFLINE.clearUser(state.user.id);
      await AUTH.signOut();
    } catch { /* still clear UI */ }
    state.user = null;
    state.habits = [];
    state.weeklyPlans = [];
    state.weeklyHabits = [];
    state.checkIns = [];
    state.reflections = [];
    state.pendingCount = 0;
    state.modal = null;
    state.mode = "signedOut";
    renderModal();
    renderAuthOrStatus();
  }

  function renderToast() {
    const root = document.getElementById("toast-root");
    root.innerHTML = state.toast ? `<div class="toast">${A.icons.check}<span>${esc(state.toast)}</span></div>` : "";
  }

  /* ============================================================
     Boot & Service Worker Registration
     ============================================================ */
  async function loadSignedInSession(sessionUser) {
    state.user = sessionUser;
    state.mode = "loading";
    renderAuthOrStatus();

    try {
      state.pendingCount = await OFFLINE.count(sessionUser.id);
    } catch {
      state.pendingCount = 0;
    }

    if (navigator.onLine) {
      try {
        await syncPendingOps();
        await refreshFromCloud();
        state.mode = "app";
        renderApp();
        return;
      } catch (err) {
        // Fallback to cached snapshot if available
        const cached = await OFFLINE.loadSnapshot(sessionUser.id).catch(() => null);
        if (cached?.data) {
          Object.assign(state, cached.data);
          state.syncStatus = "offline";
          state.mode = "app";
          ensureStagedDefaults();
          renderApp();
          showToast("Showing saved offline copy");
          return;
        }
        state.mode = "error";
        state.errorMessage = err.message || "Unable to load your account right now.";
        renderAuthOrStatus();
        return;
      }
    }

    // Offline launch
    const cached = await OFFLINE.loadSnapshot(sessionUser.id).catch(() => null);
    if (cached?.data) {
      Object.assign(state, cached.data);
      state.syncStatus = "offline";
      state.mode = "app";
      ensureStagedDefaults();
      renderApp();
    } else {
      state.mode = "error";
      state.errorMessage = "You appear to be offline and no local copy is cached yet.";
      renderAuthOrStatus();
    }
  }

  async function boot() {
    if (!AUTH.isConfigured()) {
      state.mode = "setup";
      renderAuthOrStatus();
      return;
    }

    // Surface any OAuth error returned by Google or Supabase instead of silently returning to Sign-In
    const qParams = new URLSearchParams(window.location.search || "");
    const hParams = new URLSearchParams((window.location.hash || "").replace(/^#/, ""));
    const oauthErr = qParams.get("error_description") || hParams.get("error_description") || qParams.get("error") || hParams.get("error");
    if (oauthErr) {
      state.mode = "error";
      state.errorMessage = `Sign-in could not finish: ${oauthErr.replace(/\+/g, " ")}`;
      renderAuthOrStatus();
      // Clean the error out of the address bar so Try Again starts fresh
      try {
        window.history.replaceState({}, document.title, window.location.pathname);
      } catch { /* ignore */ }
      return;
    }

    const client = AUTH.getClient();
    if (!client) {
      state.mode = "error";
      state.errorMessage = "Could not load the Supabase client library. Check your internet connection and refresh.";
      renderAuthOrStatus();
      return;
    }

    try {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      if (data?.session?.user) {
        await loadSignedInSession(data.session.user);
      } else {
        state.mode = "signedOut";
        renderAuthOrStatus();
      }
    } catch (err) {
      state.mode = "error";
      state.errorMessage = err.message || "Could not check sign-in status.";
      renderAuthOrStatus();
    }

    client.auth.onAuthStateChange(async (event, session) => {
      if (event === "SIGNED_IN" && session?.user && (!state.user || state.user.id !== session.user.id)) {
        await loadSignedInSession(session.user);
      } else if (event === "SIGNED_OUT") {
        state.user = null;
        state.mode = "signedOut";
        renderAuthOrStatus();
      }
    });
  }

  window.addEventListener("online", () => { syncPendingOps(); });
  window.addEventListener("offline", () => { state.syncStatus = "offline"; updateSyncPillDOM(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) flushReflectionDraftNow(); });
  window.addEventListener("pagehide", () => { flushReflectionDraftNow(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.modal) closeModal(); });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  boot();
})();
