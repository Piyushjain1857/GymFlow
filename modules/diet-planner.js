import {
  ALLERGEN_OPTIONS,
  INDIAN_FOODS,
  WEEKDAYS,
  buildDeterministicWeeklyPlan,
  calculateNutritionTargets,
  filterFoodsByPreferences,
  findSubstitutions,
  sumMealItems
} from "../lib/indian-foods.js";
import { askAiDietSuggestions } from "../lib/api-client.js";
import { collections, confirmDialog, dateLabel, escapeHtml, pageHeader, today, withButtonLoading } from "./utils.js";

const MEAL_SLOTS = [
  ["breakfast", "Breakfast"],
  ["lunch", "Lunch"],
  ["dinner", "Dinner"],
  ["snack", "Snacks"]
];

export const dietPlannerModule = {
  selectedDay: "Mon",
  activePlanId: null,
  draftPlan: null,
  aiSuggestion: "",

  render(context) {
    const me = context.myMember || {};
    const myUid = context.profile?.uid || "guest-user";
    const savedPlans = (context.data.diet_plans || [])
      .filter((p) => !p.uid || p.uid === myUid)
      .sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));

    if (!this.draftPlan) {
      if (savedPlans.length && !this.activePlanId) {
        this.activePlanId = savedPlans[0].id;
        this.draftPlan = JSON.parse(JSON.stringify(savedPlans[0]));
      } else {
        const initPrefs = {
          dietType: "veg",
          goal: me.gymGoal?.toLowerCase().includes("loss") ? "fat_loss" : me.gymGoal?.toLowerCase().includes("gain") ? "muscle_gain" : "maintenance",
          activityLevel: "moderate",
          weightKg: Number(me.initWeight) || 70,
          heightCm: Number(me.initHeight) || 170,
          age: 28,
          gender: me.gender || "Male",
          allergies: [],
          foodNotes: ""
        };
        const targets = calculateNutritionTargets(initPrefs);
        this.draftPlan = {
          name: "My Indian Fitness Plan",
          preferences: initPrefs,
          targets,
          weeklyMeals: buildDeterministicWeeklyPlan({ preferences: initPrefs, targets }),
          waterIntakeMl: 0,
          waterDate: today()
        };
      }
    }

    const plan = this.draftPlan;
    const prefs = plan.preferences || {};
    const targets = plan.targets || calculateNutritionTargets(prefs);
    const dayMeals = (plan.weeklyMeals && plan.weeklyMeals[this.selectedDay]) || { breakfast: [], lunch: [], dinner: [], snack: [] };
    const dayItems = [...(dayMeals.breakfast || []), ...(dayMeals.lunch || []), ...(dayMeals.dinner || []), ...(dayMeals.snack || [])];
    const dayTotals = sumMealItems(dayItems);

    const waterToday = plan.waterDate === today() ? Number(plan.waterIntakeMl || 0) : 0;
    const waterPct = Math.min(100, Math.round((waterToday / Math.max(1, targets.waterMl)) * 100));
    const allowedFoods = filterFoodsByPreferences({ dietType: prefs.dietType, allergies: prefs.allergies });

    return `
      ${pageHeader(
        "Indian Diet Planner",
        `<button class="primary-button" id="save-diet-plan-btn" type="button">
          <span class="material-symbols-outlined">bookmark_added</span> Save Meal Plan
        </button>`
      )}

      <div class="banner info-banner" style="padding:12px 14px; border-radius:var(--r-md); border:1px solid var(--line); background:var(--surface-soft); margin-bottom:16px; font-size:0.84rem; color:var(--text-muted); display:flex; align-items:center; gap:10px;">
        <span class="material-symbols-outlined" style="color:var(--warning); font-size:20px;">medical_information</span>
        <span>Calorie &amp; macro estimates are calculated deterministically for general fitness. If you have diabetes, PCOS, kidney disease, food intolerances, or medical dietary needs, consult a registered dietitian or physician.</span>
      </div>

      <div class="metric-grid">
        <article class="metric"><span>Daily Calories</span><strong>${targets.calories} kcal</strong></article>
        <article class="metric"><span>Protein</span><strong>${targets.protein} g</strong></article>
        <article class="metric"><span>Carbohydrates</span><strong>${targets.carbs} g</strong></article>
        <article class="metric"><span>Fats</span><strong>${targets.fat} g</strong></article>
      </div>

      <div class="work-grid" style="margin-top:16px;">
        <form class="panel stack" id="diet-prefs-form">
          <div class="panel-heading"><h2>Preferences &amp; Targets</h2></div>
          <div class="form-grid">
            <label>Plan Name<input name="name" value="${escapeHtml(plan.name || "My Indian Fitness Plan")}" maxlength="80" required /></label>
            <label>Diet Type
              <select name="dietType">
                <option value="veg" ${prefs.dietType === "veg" ? "selected" : ""}>Vegetarian</option>
                <option value="eggetarian" ${prefs.dietType === "eggetarian" ? "selected" : ""}>Eggetarian</option>
                <option value="non-veg" ${prefs.dietType === "non-veg" ? "selected" : ""}>Non-Vegetarian</option>
              </select>
            </label>
            <label>Fitness Goal
              <select name="goal">
                <option value="fat_loss" ${prefs.goal === "fat_loss" ? "selected" : ""}>Fat Loss</option>
                <option value="maintenance" ${prefs.goal === "maintenance" ? "selected" : ""}>Maintenance</option>
                <option value="muscle_gain" ${prefs.goal === "muscle_gain" ? "selected" : ""}>Muscle Gain</option>
              </select>
            </label>
            <label>Activity Level
              <select name="activityLevel">
                <option value="sedentary" ${prefs.activityLevel === "sedentary" ? "selected" : ""}>Sedentary (Desk job)</option>
                <option value="light" ${prefs.activityLevel === "light" ? "selected" : ""}>Light (1–3 days/wk)</option>
                <option value="moderate" ${prefs.activityLevel === "moderate" ? "selected" : ""}>Moderate (3–5 days/wk)</option>
                <option value="active" ${prefs.activityLevel === "active" ? "selected" : ""}>Active (6–7 days/wk)</option>
              </select>
            </label>
            <label>Weight (kg, optional)<input name="weightKg" type="number" min="35" max="220" step="0.5" value="${escapeHtml(String(prefs.weightKg || 70))}" /></label>
            <label>Height (cm, optional)<input name="heightCm" type="number" min="120" max="230" value="${escapeHtml(String(prefs.heightCm || 170))}" /></label>
            <label>Age (optional)<input name="age" type="number" min="16" max="85" value="${escapeHtml(String(prefs.age || 28))}" /></label>
            <label>Gender
              <select name="gender">
                <option value="Male" ${prefs.gender === "Male" ? "selected" : ""}>Male</option>
                <option value="Female" ${prefs.gender === "Female" ? "selected" : ""}>Female</option>
              </select>
            </label>
          </div>
          <div>
            <strong style="font-size:0.85rem; display:block; margin-bottom:6px;">Food Allergies (strictly excluded)</strong>
            <div style="display:flex; flex-wrap:wrap; gap:10px;">
              ${ALLERGEN_OPTIONS.map((al) => `
                <label class="checkbox-label" style="font-size:0.82rem;">
                  <input type="checkbox" name="allergies" value="${al.id}" ${(prefs.allergies || []).includes(al.id) ? "checked" : ""} />
                  ${escapeHtml(al.label)}
                </label>
              `).join("")}
            </div>
          </div>
          <label>Food Preferences / Notes
            <input name="foodNotes" value="${escapeHtml(prefs.foodNotes || "")}" placeholder="e.g. Prefer North Indian home food, low spice" maxlength="120" />
          </label>
          <div class="button-row">
            <button class="primary-button" type="submit">Generate Weekly Plan</button>
            <button class="ghost-button" type="button" id="ai-diet-tips-btn">
              <span class="material-symbols-outlined">auto_awesome</span> AI Swap &amp; Timing Tips
            </button>
          </div>
        </form>

        <section class="panel stack">
          <div class="panel-heading">
            <h2>Water Intake Tracker</h2>
            <span>${waterToday} / ${targets.waterMl} ml</span>
          </div>
          <div style="background:var(--line-soft); border-radius:999px; height:12px; overflow:hidden;">
            <div style="width:${waterPct}%; height:100%; background:var(--teal); transition:width 0.3s ease;"></div>
          </div>
          <div class="button-row">
            <button type="button" class="primary-button compact" data-water-delta="250">+250 ml Glass</button>
            <button type="button" class="ghost-button compact" data-water-delta="500">+500 ml Bottle</button>
            <button type="button" class="ghost-button compact" data-water-delta="-250">-250 ml</button>
          </div>

          ${
            this.aiSuggestion
              ? `<div style="margin-top:8px; padding:12px; border-radius:var(--r-md); background:var(--surface-soft); border:1px solid var(--line); font-size:0.86rem; line-height:1.5;">
                  <strong style="display:block; margin-bottom:4px;">AI Meal Coach Suggestions</strong>
                  ${escapeHtml(this.aiSuggestion).replace(/\n/g, "<br/>")}
                </div>`
              : ""
          }

          <hr style="border:none; border-top:1px solid var(--line); margin:4px 0;" />
          <div class="panel-heading"><h2>Saved Meal Plans</h2><span>${savedPlans.length}</span></div>
          ${
            savedPlans.length
              ? `<div class="stack" style="gap:8px;">
                  ${savedPlans.map((sp) => `
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:10px 12px; border:1px solid ${sp.id === this.activePlanId ? "var(--teal)" : "var(--line)"}; border-radius:var(--r-sm);">
                      <div>
                        <strong style="font-size:0.9rem;">${escapeHtml(sp.name || "Saved Plan")}</strong>
                        <small style="display:block; color:var(--text-muted);">${escapeHtml(String(sp.targets?.calories || "-"))} kcal · ${dateLabel(sp.updatedAt || sp.createdAt)}</small>
                      </div>
                      <div class="row-actions">
                        <button class="ghost-button compact" type="button" data-load-diet="${escapeHtml(sp.id)}">Load</button>
                        <button class="icon-btn" type="button" data-delete-diet="${escapeHtml(sp.id)}" title="Delete Plan"><span class="material-symbols-outlined">delete</span></button>
                      </div>
                    </div>
                  `).join("")}
                </div>`
              : `<p class="panel-hint">Click "Save Meal Plan" to store your weekly plan in your account.</p>`
          }
        </section>
      </div>

      <section class="panel stack" style="margin-top:18px;">
        <div class="panel-heading" style="flex-wrap:wrap; gap:8px;">
          <h2>Weekly Meal Planner — ${escapeHtml(this.selectedDay)}</h2>
          <span>Planned: ${dayTotals.calories} kcal · P ${dayTotals.protein}g · C ${dayTotals.carbs}g · F ${dayTotals.fat}g</span>
        </div>

        <div class="tabs-header" style="display:flex; gap:6px; overflow-x:auto; padding-bottom:6px; border-bottom:1px solid var(--line);">
          ${WEEKDAYS.map((day) => `
            <button type="button" class="tab-btn compact ${this.selectedDay === day ? "active" : ""}" data-diet-day="${day}">${day}</button>
          `).join("")}
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap:14px;">
          ${MEAL_SLOTS.map(([slotKey, slotLabel]) => {
            const items = dayMeals[slotKey] || [];
            const slotSum = sumMealItems(items);
            return `
              <div class="panel stack" style="padding:14px; border:1px solid var(--line); background:var(--surface-soft);">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <strong>${slotLabel}</strong>
                  <small style="color:var(--text-muted);">${slotSum.calories} kcal · ${slotSum.protein}g P</small>
                </div>
                <div class="stack" style="gap:8px;">
                  ${
                    items.length
                      ? items.map((item, idx) => {
                          const subs = findSubstitutions(item.foodId, prefs);
                          return `
                            <div style="padding:8px 10px; border-radius:var(--r-sm); background:var(--surface); border:1px solid var(--line); font-size:0.84rem;">
                              <div style="display:flex; justify-content:space-between; gap:6px; align-items:flex-start;">
                                <strong>${escapeHtml(item.name)}</strong>
                                <button type="button" class="icon-btn" data-remove-food="${slotKey}:${idx}" title="Remove"><span class="material-symbols-outlined" style="font-size:16px;">close</span></button>
                              </div>
                              <small style="color:var(--text-muted); display:block;">${item.calories} kcal · P ${item.protein}g · C ${item.carbs}g · F ${item.fat}g</small>
                              ${
                                subs.length
                                  ? `<select data-swap-food="${slotKey}:${idx}" style="margin-top:6px; width:100%; font-size:0.78rem; padding:4px 6px;">
                                      <option value="">Swap with...</option>
                                      ${subs.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${s.protein}g P)</option>`).join("")}
                                    </select>`
                                  : ""
                              }
                            </div>
                          `;
                        }).join("")
                      : `<small style="color:var(--text-muted);">No items in ${slotLabel}.</small>`
                  }
                </div>
                <div style="display:flex; gap:6px; margin-top:auto;">
                  <select data-add-food-select="${slotKey}" style="flex:1; font-size:0.8rem;">
                    <option value="">+ Add Indian food...</option>
                    ${allowedFoods.map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)} (${f.calories} kcal)</option>`).join("")}
                  </select>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </section>
    `;
  },

  bind(root, context) {
    const prefsForm = root.querySelector("#diet-prefs-form");
    const readPrefsFromForm = () => {
      const fd = new FormData(prefsForm);
      const allergies = fd.getAll("allergies").map(String);
      return {
        name: String(fd.get("name") || "My Indian Fitness Plan").trim(),
        preferences: {
          dietType: String(fd.get("dietType") || "veg"),
          goal: String(fd.get("goal") || "maintenance"),
          activityLevel: String(fd.get("activityLevel") || "moderate"),
          weightKg: Number(fd.get("weightKg") || 70),
          heightCm: Number(fd.get("heightCm") || 170),
          age: Number(fd.get("age") || 28),
          gender: String(fd.get("gender") || "Male"),
          allergies,
          foodNotes: String(fd.get("foodNotes") || "").trim()
        }
      };
    };

    prefsForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const { name, preferences } = readPrefsFromForm();
      const targets = calculateNutritionTargets(preferences);
      this.draftPlan = {
        ...this.draftPlan,
        name,
        preferences,
        targets,
        weeklyMeals: buildDeterministicWeeklyPlan({ preferences, targets })
      };
      context.toast("Weekly Indian meal plan generated.");
      context.refreshView();
    });

    root.querySelector("#ai-diet-tips-btn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const { preferences } = readPrefsFromForm();
      const targets = calculateNutritionTargets(preferences);
      await withButtonLoading(btn, async () => {
        try {
          const res = await askAiDietSuggestions(context, {
            targets,
            dietType: preferences.dietType,
            allergies: preferences.allergies,
            goal: preferences.goal
          });
          this.aiSuggestion = res.suggestion || "";
          context.refreshView();
        } catch (err) {
          context.toast(err.message || "AI suggestions unavailable.");
        }
      }, "Thinking...");
    });

    root.querySelectorAll("[data-diet-day]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.selectedDay = btn.dataset.dietDay;
        context.refreshView();
      });
    });

    root.querySelectorAll("[data-water-delta]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const delta = Number(btn.dataset.waterDelta || 0);
        const current = this.draftPlan.waterDate === today() ? Number(this.draftPlan.waterIntakeMl || 0) : 0;
        this.draftPlan.waterDate = today();
        this.draftPlan.waterIntakeMl = Math.max(0, current + delta);
        context.refreshView();
      });
    });

    root.querySelectorAll("[data-remove-food]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [slotKey, idxStr] = btn.dataset.removeFood.split(":");
        const dayObj = this.draftPlan.weeklyMeals?.[this.selectedDay];
        if (!dayObj || !Array.isArray(dayObj[slotKey])) return;
        dayObj[slotKey].splice(Number(idxStr), 1);
        context.refreshView();
      });
    });

    root.querySelectorAll("[data-swap-food]").forEach((select) => {
      select.addEventListener("change", () => {
        const newId = select.value;
        if (!newId) return;
        const food = INDIAN_FOODS.find((f) => f.id === newId);
        if (!food) return;
        const [slotKey, idxStr] = select.dataset.swapFood.split(":");
        const dayObj = this.draftPlan.weeklyMeals?.[this.selectedDay];
        if (!dayObj || !Array.isArray(dayObj[slotKey])) return;
        dayObj[slotKey][Number(idxStr)] = {
          foodId: food.id,
          name: food.name,
          qty: 1,
          calories: food.calories,
          protein: food.protein,
          carbs: food.carbs,
          fat: food.fat
        };
        context.toast(`Swapped with ${food.name}`);
        context.refreshView();
      });
    });

    root.querySelectorAll("[data-add-food-select]").forEach((select) => {
      select.addEventListener("change", () => {
        const food = INDIAN_FOODS.find((f) => f.id === select.value);
        if (!food) return;
        const slotKey = select.dataset.addFoodSelect;
        this.draftPlan.weeklyMeals[this.selectedDay][slotKey] ||= [];
        this.draftPlan.weeklyMeals[this.selectedDay][slotKey].push({
          foodId: food.id,
          name: food.name,
          qty: 1,
          calories: food.calories,
          protein: food.protein,
          carbs: food.carbs,
          fat: food.fat
        });
        context.refreshView();
      });
    });

    root.querySelector("#save-diet-plan-btn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const { name, preferences } = readPrefsFromForm();
      const targets = calculateNutritionTargets(preferences);
      await withButtonLoading(btn, async () => {
        try {
          const payload = {
            ...(this.activePlanId ? { id: this.activePlanId } : {}),
            uid: context.profile?.uid || "guest-user",
            memberId: context.myMemberId || context.myMember?.id || "guest-member",
            name,
            preferences,
            targets,
            weeklyMeals: this.draftPlan.weeklyMeals,
            waterIntakeMl: this.draftPlan.waterIntakeMl || 0,
            waterDate: this.draftPlan.waterDate || today()
          };
          const saved = await context.services.data.save(collections.dietPlans, payload);
          this.activePlanId = saved.id;
          this.draftPlan = JSON.parse(JSON.stringify(saved));
          context.toast("Diet plan saved.");
          context.applyChange(collections.dietPlans, saved);
        } catch (err) {
          context.toast(err.message || "Failed to save diet plan.");
        }
      }, "Saving...");
    });

    root.querySelectorAll("[data-load-diet]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = (context.data.diet_plans || []).find((p) => p.id === btn.dataset.loadDiet);
        if (!found) return;
        this.activePlanId = found.id;
        this.draftPlan = JSON.parse(JSON.stringify(found));
        context.toast(`Loaded "${found.name}"`);
        context.refreshView();
      });
    });

    root.querySelectorAll("[data-delete-diet]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await confirmDialog({
          title: "Delete saved meal plan?",
          body: "This permanently removes the saved meal plan.",
          confirmText: "Delete"
        });
        if (!ok) return;
        const id = btn.dataset.deleteDiet;
        await context.services.data.remove(collections.dietPlans, id);
        if (this.activePlanId === id) {
          this.activePlanId = null;
          this.draftPlan = null;
        }
        context.toast("Meal plan deleted.");
        context.applyRemoval(collections.dietPlans, id);
      });
    });
  }
};
