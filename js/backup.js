/* ============================================================
   Little Things — Full JSON Backup, Conflict-Safe Restore &
   Readable Markdown Journal Export
   ============================================================ */

(function () {
  "use strict";

  const BACKUP_FORMAT = "little-things-backup";
  const BACKUP_VERSION = 1;

  function triggerDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function todayStamp() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function buildBackupObject(state) {
    return {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      preferences: {
        week_start_day: state.preferences.week_start_day,
        timezone: state.preferences.timezone
      },
      habits: state.habits.map((h) => ({
        id: h.id,
        starter_habit_id: h.starter_habit_id,
        category: h.category,
        title: h.title,
        tip: h.tip,
        effort: h.effort,
        tags: h.tags || [],
        is_favourite: Boolean(h.is_favourite),
        is_paused: Boolean(h.is_paused),
        is_custom: Boolean(h.is_custom),
        updated_at: h.updated_at
      })),
      weeklyPlans: state.weeklyPlans.map((wp) => ({
        id: wp.id,
        week_start_date: wp.week_start_date,
        week_end_date: wp.week_end_date,
        week_start_day: wp.week_start_day,
        plan_type: wp.plan_type,
        weekly_note: wp.weekly_note || "",
        updated_at: wp.updated_at
      })),
      weeklyHabits: state.weeklyHabits.map((wh) => ({
        id: wh.id,
        weekly_plan_id: wh.weekly_plan_id,
        category: wh.category,
        habit_id: wh.habit_id,
        title_snapshot: wh.title_snapshot,
        tip_snapshot: wh.tip_snapshot,
        effort_snapshot: wh.effort_snapshot,
        outcome: wh.outcome,
        review_note: wh.review_note || "",
        updated_at: wh.updated_at
      })),
      dailyCheckIns: state.checkIns.map((ci) => ({
        entry_date: ci.entry_date,
        category: ci.category,
        status: ci.status,
        weekly_habit_id: ci.weekly_habit_id,
        updated_at: ci.updated_at
      })),
      dailyReflections: state.reflections.map((r) => ({
        entry_date: r.entry_date,
        note: r.note || "",
        updated_at: r.updated_at
      }))
    };
  }

  function downloadJSONBackup(state) {
    const payload = buildBackupObject(state);
    const filename = `little-things-backup-${todayStamp()}.json`;
    triggerDownload(filename, JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
    return payload.exportedAt;
  }

  function downloadMarkdownJournal(state) {
    const statusWord = { done: "Done", partial: "A Little", rest: "Rest Day" };
    const lines = [
      "# Little Things — Personal Journal Export",
      "",
      `Exported on ${todayStamp()}`,
      "",
      "---",
      ""
    ];

    const dates = new Set();
    state.checkIns.forEach((c) => dates.add(c.entry_date));
    state.reflections.forEach((r) => {
      if (r.note && r.note.trim()) dates.add(r.entry_date);
    });
    const sortedDates = [...dates].sort().reverse();

    if (!sortedDates.length) {
      lines.push("No daily check-ins or reflections recorded yet.");
    }

    sortedDates.forEach((date) => {
      const checks = state.checkIns.filter((c) => c.entry_date === date);
      const ref = state.reflections.find((r) => r.entry_date === date);
      lines.push(`## ${date}`);
      lines.push("");
      if (checks.length) {
        ["food", "movement", "hydration"].forEach((cat) => {
          const ci = checks.find((x) => x.category === cat);
          const label = cat.charAt(0).toUpperCase() + cat.slice(1);
          if (ci) {
            const wh = state.weeklyHabits.find((w) => w.id === ci.weekly_habit_id);
            const title = wh ? ` — ${wh.title_snapshot}` : "";
            lines.push(`- **${label}:** ${statusWord[ci.status] || ci.status}${title}`);
          } else {
            lines.push(`- **${label}:** Not recorded`);
          }
        });
        lines.push("");
      }
      if (ref && ref.note && ref.note.trim()) {
        lines.push(`> ${ref.note.trim().replace(/\n/g, "\n> ")}`);
        lines.push("");
      }
    });

    const filename = `little-things-journal-${todayStamp()}.md`;
    triggerDownload(filename, lines.join("\n"), "text/markdown;charset=utf-8");
  }

  /* Parses and previews backup conflicts against live cloud state */
  function analyzeBackup(rawText, currentState) {
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error("That file could not be read as valid JSON.");
    }

    if (parsed.format !== BACKUP_FORMAT || !Array.isArray(parsed.habits)) {
      throw new Error("This does not look like a Little Things backup file.");
    }

    const curCheckMap = new Map(
      currentState.checkIns.map((c) => [`${c.entry_date}::${c.category}`, c])
    );
    const curRefMap = new Map(
      currentState.reflections.map((r) => [r.entry_date, r])
    );
    const curHabitByKey = new Map();
    currentState.habits.forEach((h) => {
      if (h.starter_habit_id) curHabitByKey.set(`starter::${h.starter_habit_id}`, h);
      curHabitByKey.set(`title::${h.category}::${h.title.toLowerCase()}`, h);
    });

    let newerConflicts = 0;
    let newCheckIns = 0;
    (parsed.dailyCheckIns || []).forEach((ci) => {
      const existing = curCheckMap.get(`${ci.entry_date}::${ci.category}`);
      if (!existing) {
        newCheckIns++;
      } else if (existing.updated_at && ci.updated_at && existing.updated_at > ci.updated_at) {
        newerConflicts++;
      }
    });

    let newReflections = 0;
    (parsed.dailyReflections || []).forEach((r) => {
      const existing = curRefMap.get(r.entry_date);
      if (!existing) {
        newReflections++;
      } else if (existing.updated_at && r.updated_at && existing.updated_at > r.updated_at) {
        newerConflicts++;
      }
    });

    let newHabits = 0;
    (parsed.habits || []).forEach((h) => {
      const match =
        (h.starter_habit_id && curHabitByKey.get(`starter::${h.starter_habit_id}`)) ||
        curHabitByKey.get(`title::${h.category}::${(h.title || "").toLowerCase()}`);
      if (!match) newHabits++;
    });

    const curPlanDates = new Set(currentState.weeklyPlans.map((w) => w.week_start_date));
    const newPlans = (parsed.weeklyPlans || []).filter(
      (wp) => !curPlanDates.has(wp.week_start_date)
    ).length;

    return {
      backup: parsed,
      summary: {
        exportedAt: parsed.exportedAt || "Unknown date",
        totalHabits: (parsed.habits || []).length,
        newHabits,
        totalPlans: (parsed.weeklyPlans || []).length,
        newPlans,
        totalCheckIns: (parsed.dailyCheckIns || []).length,
        newCheckIns,
        totalReflections: (parsed.dailyReflections || []).length,
        newReflections,
        newerConflicts
      }
    };
  }

  /* Restores safely without duplicates or silent overwrites.
     mode: 'skip-newer' (default, safest) | 'overwrite' */
  async function applyRestore(userId, backup, currentState, mode = "skip-newer") {
    const db = window.LT_DB;
    const stats = { habitsAdded: 0, habitsUpdated: 0, plansAdded: 0, checkInsRestored: 0, reflectionsRestored: 0, skipped: 0 };

    // 1. Habits (match by starter_habit_id or category+title to prevent duplicates)
    const habitIdMap = new Map();
    const curByStarter = new Map();
    const curByTitle = new Map();
    currentState.habits.forEach((h) => {
      if (h.starter_habit_id) curByStarter.set(h.starter_habit_id, h);
      curByTitle.set(`${h.category}::${h.title.toLowerCase()}`, h);
    });

    for (const h of backup.habits || []) {
      const existing =
        (h.starter_habit_id && curByStarter.get(h.starter_habit_id)) ||
        curByTitle.get(`${h.category}::${(h.title || "").toLowerCase()}`);

      if (existing) {
        habitIdMap.set(h.id, existing.id);
        const cloudIsNewer = existing.updated_at && h.updated_at && existing.updated_at > h.updated_at;
        if (mode === "skip-newer" && cloudIsNewer) {
          stats.skipped++;
          continue;
        }
        await db.updateUserHabit(userId, existing.id, {
          title: h.title,
          tip: h.tip || "",
          effort: h.effort || "Gentle",
          tags: h.tags || [],
          is_favourite: Boolean(h.is_favourite),
          is_paused: Boolean(h.is_paused)
        });
        stats.habitsUpdated++;
      } else {
        const created = await db.createUserHabit(userId, {
          category: h.category,
          title: h.title,
          tip: h.tip || "",
          effort: h.effort || "Gentle",
          tags: h.tags || ["personal"]
        });
        habitIdMap.set(h.id, created.id);
        stats.habitsAdded++;
      }
    }

    // 2. Weekly plans & weekly habits (replay chronologically through RPC if missing)
    const curPlanByStart = new Map(currentState.weeklyPlans.map((w) => [w.week_start_date, w]));
    const curWhByPlanCat = new Map(
      currentState.weeklyHabits.map((wh) => [`${wh.weekly_plan_id}::${wh.category}`, wh])
    );

    const backupWhByPlan = new Map();
    (backup.weeklyHabits || []).forEach((wh) => {
      if (!backupWhByPlan.has(wh.weekly_plan_id)) backupWhByPlan.set(wh.weekly_plan_id, []);
      backupWhByPlan.get(wh.weekly_plan_id).push(wh);
    });

    const sortedPlans = [...(backup.weeklyPlans || [])].sort((a, b) =>
      a.week_start_date.localeCompare(b.week_start_date)
    );

    // If live account has zero plans yet, align week_start_day to backup's first plan
    if (!currentState.weeklyPlans.length && sortedPlans.length) {
      const firstDay = sortedPlans[0].week_start_day;
      if (firstDay && firstDay !== currentState.preferences.week_start_day) {
        await db.requestWeekStartChange(firstDay);
      }
    }

    const whIdMap = new Map();
    for (const bp of sortedPlans) {
      let targetPlanId = curPlanByStart.get(bp.week_start_date)?.id;
      const bSlots = backupWhByPlan.get(bp.id) || [];

      if (!targetPlanId && bSlots.length === 3) {
        const findSlotHabit = (cat) => {
          const slot = bSlots.find((s) => s.category === cat);
          if (!slot) return null;
          if (slot.habit_id && habitIdMap.has(slot.habit_id)) return habitIdMap.get(slot.habit_id);
          return currentState.habits.find((x) => x.category === cat)?.id || null;
        };
        const foodId = findSlotHabit("food");
        const moveId = findSlotHabit("movement");
        const hydId = findSlotHabit("hydration");

        if (foodId && moveId && hydId) {
          try {
            targetPlanId = await db.createWeeklyPlanWithHabits({
              weekStartDate: bp.week_start_date,
              weekStartDay: bp.week_start_day,
              foodHabitId: foodId,
              movementHabitId: moveId,
              hydrationHabitId: hydId,
              weeklyNote: bp.weekly_note || "",
              planType: bp.plan_type || "standard"
            });
            stats.plansAdded++;
          } catch {
            // Skip plans that violate continuity with newer existing plans
            stats.skipped++;
            continue;
          }
        }
      }

      if (targetPlanId) {
        // Reload weekly_habits for this plan if newly created
        const freshPlanWh = await window.LT_AUTH.getClient()
          .from("weekly_habits")
          .select("*")
          .eq("weekly_plan_id", targetPlanId)
          .eq("user_id", userId);
        (freshPlanWh.data || []).forEach((w) => {
          curWhByPlanCat.set(`${targetPlanId}::${w.category}`, w);
        });

        for (const slot of bSlots) {
          const liveWh = curWhByPlanCat.get(`${targetPlanId}::${slot.category}`);
          if (liveWh) {
            whIdMap.set(slot.id, liveWh.id);
            const cloudIsNewer = liveWh.updated_at && slot.updated_at && liveWh.updated_at > slot.updated_at;
            if (!(mode === "skip-newer" && cloudIsNewer) && (slot.outcome || slot.review_note)) {
              await db.updateWeeklyHabitReview(userId, liveWh.id, slot.outcome, slot.review_note);
            }
          }
        }
      }
    }

    // 3. Daily check-ins (skip if cloud row is newer unless overwrite selected)
    const curCheckMap = new Map(
      currentState.checkIns.map((c) => [`${c.entry_date}::${c.category}`, c])
    );
    for (const ci of backup.dailyCheckIns || []) {
      const targetWhId = whIdMap.get(ci.weekly_habit_id);
      if (!targetWhId) {
        stats.skipped++;
        continue;
      }
      const existing = curCheckMap.get(`${ci.entry_date}::${ci.category}`);
      const cloudIsNewer = existing?.updated_at && ci.updated_at && existing.updated_at > ci.updated_at;
      if (mode === "skip-newer" && cloudIsNewer) {
        stats.skipped++;
        continue;
      }
      await db.upsertCheckIn(userId, {
        weeklyHabitId: targetWhId,
        entryDate: ci.entry_date,
        category: ci.category,
        status: ci.status,
        clientUpdatedAt: ci.updated_at || new Date().toISOString()
      });
      stats.checkInsRestored++;
    }

    // 4. Daily reflections (skip if cloud row is newer unless overwrite selected)
    const curRefMap = new Map(currentState.reflections.map((r) => [r.entry_date, r]));
    for (const r of backup.dailyReflections || []) {
      const existing = curRefMap.get(r.entry_date);
      const cloudIsNewer = existing?.updated_at && r.updated_at && existing.updated_at > r.updated_at;
      if (mode === "skip-newer" && cloudIsNewer) {
        stats.skipped++;
        continue;
      }
      if ((r.note || "").trim()) {
        await db.upsertReflection(userId, r.entry_date, r.note, r.updated_at || new Date().toISOString());
        stats.reflectionsRestored++;
      }
    }

    return stats;
  }

  window.LT_BACKUP = {
    downloadJSONBackup,
    downloadMarkdownJournal,
    analyzeBackup,
    applyRestore
  };
})();
