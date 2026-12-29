/* ============================================================
   Little Things — Supabase Database & RPC Layer
   Respects all Phase B v3 RLS policies, column grants, and
   RPC-only weekly-plan / transition safeguards.
   ============================================================ */

(function () {
  "use strict";

  const sb = () => {
    const c = window.LT_AUTH.getClient();
    if (!c) throw new Error("Supabase client is unavailable.");
    return c;
  };

  function detectBrowserTimezone() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return tz && typeof tz === "string" && tz.trim() ? tz.trim() : null;
    } catch {
      return null;
    }
  }

  async function loadAllUserData(userId) {
    const client = sb();

    const [
      profileRes,
      prefsRes,
      habitsRes,
      plansRes,
      weeklyHabitsRes,
      checkInsRes,
      reflectionsRes
    ] = await Promise.all([
      client.from("profiles").select("id, display_name, avatar_url").eq("id", userId).maybeSingle(),
      client.from("user_preferences").select("*").eq("user_id", userId).maybeSingle(),
      client.from("user_habits").select("*").eq("user_id", userId).order("category").order("created_at"),
      client.from("weekly_plans").select("*").eq("user_id", userId).order("week_start_date", { ascending: true }),
      client.from("weekly_habits").select("*").eq("user_id", userId),
      client.from("daily_check_ins").select("*").eq("user_id", userId).order("entry_date", { ascending: true }),
      client.from("daily_reflections").select("*").eq("user_id", userId).order("entry_date", { ascending: true })
    ]);

    for (const res of [profileRes, prefsRes, habitsRes, plansRes, weeklyHabitsRes, checkInsRes, reflectionsRes]) {
      if (res.error) throw res.error;
    }

    let preferences = prefsRes.data || {
      user_id: userId,
      week_start_day: "monday",
      pending_week_start_day: null,
      week_start_effective_date: null,
      timezone: null,
      last_backup_at: null
    };

    // Detect and save the user's real IANA timezone on first sign-in if NULL
    if (!preferences.timezone) {
      const detected = detectBrowserTimezone();
      if (detected) {
        const tzUpdate = await client
          .from("user_preferences")
          .update({ timezone: detected })
          .eq("user_id", userId)
          .select("*")
          .maybeSingle();
        if (!tzUpdate.error && tzUpdate.data) {
          preferences = tzUpdate.data;
        }
      }
    }

    return {
      profile: profileRes.data,
      preferences,
      habits: habitsRes.data || [],
      weeklyPlans: plansRes.data || [],
      weeklyHabits: weeklyHabitsRes.data || [],
      checkIns: checkInsRes.data || [],
      reflections: reflectionsRes.data || []
    };
  }

  /* Preferences (safe columns only: timezone, last_backup_at) */
  async function updateTimezone(userId, timezone) {
    const { data, error } = await sb()
      .from("user_preferences")
      .update({ timezone })
      .eq("user_id", userId)
      .select("*")
      .single();
    if (error) throw error;
    return data;
  }

  async function markBackupTimestamp(userId, isoTimestamp) {
    const { data, error } = await sb()
      .from("user_preferences")
      .update({ last_backup_at: isoTimestamp })
      .eq("user_id", userId)
      .select("*")
      .single();
    if (error) throw error;
    return data;
  }

  /* Week-start preference RPCs */
  async function requestWeekStartChange(targetDay) {
    const { data, error } = await sb().rpc("request_week_start_change", {
      p_target_week_start_day: targetDay
    });
    if (error) throw error;
    return data;
  }

  async function cancelWeekStartChange() {
    const { data, error } = await sb().rpc("cancel_week_start_change");
    if (error) throw error;
    return data;
  }

  /* Weekly plans & habits RPCs (NEVER direct inserts!) */
  async function createWeeklyPlanWithHabits({
    weekStartDate,
    weekStartDay,
    foodHabitId,
    movementHabitId,
    hydrationHabitId,
    weeklyNote = "",
    planType = "standard"
  }) {
    const { data, error } = await sb().rpc("create_weekly_plan_with_habits", {
      p_week_start_date: weekStartDate,
      p_week_start_day: weekStartDay,
      p_food_habit_id: foodHabitId,
      p_movement_habit_id: movementHabitId,
      p_hydration_habit_id: hydrationHabitId,
      p_weekly_note: weeklyNote,
      p_plan_type: planType
    });
    if (error) throw error;
    return data; // returns new plan uuid
  }

  async function replaceWeeklyHabit(weeklyPlanId, category, newHabitId) {
    const { error } = await sb().rpc("replace_weekly_habit", {
      p_weekly_plan_id: weeklyPlanId,
      p_category: category,
      p_new_habit_id: newHabitId
    });
    if (error) throw error;
  }

  /* Allowed direct updates on weekly_plans & weekly_habits */
  async function updateWeeklyNote(userId, planId, weeklyNote) {
    const { error } = await sb()
      .from("weekly_plans")
      .update({ weekly_note: weeklyNote })
      .eq("id", planId)
      .eq("user_id", userId);
    if (error) throw error;
  }

  async function updateWeeklyHabitReview(userId, weeklyHabitId, outcome, reviewNote) {
    const { error } = await sb()
      .from("weekly_habits")
      .update({ outcome: outcome || null, review_note: reviewNote ?? "" })
      .eq("id", weeklyHabitId)
      .eq("user_id", userId);
    if (error) throw error;
  }

  /* Daily check-ins (no row = Not recorded; 'rest' = intentional Rest Day) */
  async function upsertCheckIn(userId, { weeklyHabitId, entryDate, category, status, clientUpdatedAt }) {
    const { data, error } = await sb()
      .from("daily_check_ins")
      .upsert(
        {
          user_id: userId,
          weekly_habit_id: weeklyHabitId,
          entry_date: entryDate,
          category,
          status,
          client_updated_at: clientUpdatedAt || new Date().toISOString()
        },
        { onConflict: "user_id,entry_date,category" }
      )
      .select("*")
      .single();
    if (error) throw error;
    return data;
  }

  async function deleteCheckIn(userId, entryDate, category) {
    const { error } = await sb()
      .from("daily_check_ins")
      .delete()
      .eq("user_id", userId)
      .eq("entry_date", entryDate)
      .eq("category", category);
    if (error) throw error;
  }

  /* Daily reflections (single optional text note per date) */
  async function upsertReflection(userId, entryDate, note, clientUpdatedAt) {
    const { data, error } = await sb()
      .from("daily_reflections")
      .upsert(
        {
          user_id: userId,
          entry_date: entryDate,
          note,
          client_updated_at: clientUpdatedAt || new Date().toISOString()
        },
        { onConflict: "user_id,entry_date" }
      )
      .select("*")
      .single();
    if (error) throw error;
    return data;
  }

  async function deleteReflection(userId, entryDate) {
    const { error } = await sb()
      .from("daily_reflections")
      .delete()
      .eq("user_id", userId)
      .eq("entry_date", entryDate);
    if (error) throw error;
  }

  /* Personal habit library */
  async function createUserHabit(userId, { category, title, tip, effort, tags }) {
    const { data, error } = await sb()
      .from("user_habits")
      .insert({
        user_id: userId,
        category,
        title,
        tip: tip || "",
        effort: effort || "Gentle",
        tags: tags && tags.length ? tags : ["personal"],
        is_favourite: true,
        is_paused: false,
        is_custom: true
      })
      .select("*")
      .single();
    if (error) throw error;
    return data;
  }

  async function updateUserHabit(userId, habitId, patch) {
    const { data, error } = await sb()
      .from("user_habits")
      .update(patch)
      .eq("id", habitId)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (error) throw error;
    return data;
  }

  async function deleteUserHabit(userId, habitId) {
    const { error } = await sb()
      .from("user_habits")
      .delete()
      .eq("id", habitId)
      .eq("user_id", userId);
    if (error) throw error;
  }

  /* Executes a queued offline operation against Supabase */
  async function executeQueuedOp(userId, op) {
    const p = op.payload;
    switch (op.type) {
      case "check_in_upsert":
        return upsertCheckIn(userId, p);
      case "check_in_delete":
        return deleteCheckIn(userId, p.entryDate, p.category);
      case "reflection_upsert":
        return upsertReflection(userId, p.entryDate, p.note, p.clientUpdatedAt);
      case "reflection_delete":
        return deleteReflection(userId, p.entryDate);
      case "weekly_note_update":
        return updateWeeklyNote(userId, p.planId, p.weeklyNote);
      case "weekly_habit_review_update":
        return updateWeeklyHabitReview(userId, p.weeklyHabitId, p.outcome, p.reviewNote);
      case "user_habit_update":
        return updateUserHabit(userId, p.habitId, p.patch);
      default:
        return null;
    }
  }

  window.LT_DB = {
    detectBrowserTimezone,
    loadAllUserData,
    updateTimezone,
    markBackupTimestamp,
    requestWeekStartChange,
    cancelWeekStartChange,
    createWeeklyPlanWithHabits,
    replaceWeeklyHabit,
    updateWeeklyNote,
    updateWeeklyHabitReview,
    upsertCheckIn,
    deleteCheckIn,
    upsertReflection,
    deleteReflection,
    createUserHabit,
    updateUserHabit,
    deleteUserHabit,
    executeQueuedOp
  };
})();
