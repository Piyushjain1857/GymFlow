import assert from "node:assert/strict";
import {
  INDIAN_FOODS,
  WEEKDAYS,
  buildDeterministicWeeklyPlan,
  calculateNutritionTargets,
  filterFoodsByPreferences,
  findSubstitutions,
  sumMealItems
} from "../lib/indian-foods.js";
import { dietPlannerModule } from "../modules/diet-planner.js";

function runTests() {
  console.log("1. Testing deterministic BMR, TDEE, macros & safety floor...");
  const tGain = calculateNutritionTargets({
    weightKg: 75,
    heightCm: 178,
    age: 26,
    gender: "Male",
    activityLevel: "moderate",
    goal: "muscle_gain"
  });
  assert.ok(tGain.calories > tGain.tdee);
  assert.equal(tGain.protein, Math.round(75 * 1.6));
  assert.ok(tGain.waterMl >= 2500);

  // Safety floor on very light weight + fat loss
  const tFloor = calculateNutritionTargets({
    weightKg: 40,
    heightCm: 150,
    age: 35,
    gender: "Female",
    activityLevel: "sedentary",
    goal: "fat_loss"
  });
  assert.ok(tFloor.calories >= 1200, "Female calories must respect 1200 kcal floor");
  console.log("   ✅ Deterministic calorie & macro math passed.");

  console.log("2. Testing Indian food DB coverage, allergy exclusions & substitutions...");
  const requiredNames = ["Roti", "Rice", "Dal", "Paneer", "Milk", "Curd", "Eggs", "Chicken", "Soybean", "Oats", "Fruit", "Vegetables", "Nuts"];
  for (const keyword of requiredNames) {
    assert.ok(
      INDIAN_FOODS.some((f) => f.name.toLowerCase().includes(keyword.toLowerCase())),
      `Missing required Indian food: ${keyword}`
    );
  }

  const vegNoDairyNoNuts = filterFoodsByPreferences({ dietType: "veg", allergies: ["dairy", "nuts"] });
  assert.ok(vegNoDairyNoNuts.every((f) => f.dietTypes.includes("veg")));
  assert.ok(!vegNoDairyNoNuts.some((f) => f.allergens.includes("dairy") || f.allergens.includes("nuts")));
  assert.ok(!vegNoDairyNoNuts.some((f) => f.id === "chicken_breast" || f.id === "eggs_boiled"));

  const paneerSwaps = findSubstitutions("paneer_lowfat", { dietType: "veg", allergies: ["dairy"] });
  assert.ok(paneerSwaps.length > 0);
  assert.ok(!paneerSwaps.some((s) => s.allergens.includes("dairy")));
  console.log("   ✅ Allergy exclusion & substitution logic passed.");

  console.log("3. Testing 7-day deterministic weekly plan & dietPlannerModule render...");
  const prefs = { dietType: "veg", allergies: ["dairy", "eggs"], goal: "fat_loss", weightKg: 72, heightCm: 172, age: 29, gender: "Male", activityLevel: "moderate" };
  const targets = calculateNutritionTargets(prefs);
  const weekly = buildDeterministicWeeklyPlan({ preferences: prefs, targets });
  assert.deepEqual(Object.keys(weekly), WEEKDAYS);
  for (const day of WEEKDAYS) {
    const items = [...weekly[day].breakfast, ...weekly[day].lunch, ...weekly[day].dinner, ...weekly[day].snack];
    assert.ok(items.length >= 6);
    const sum = sumMealItems(items);
    assert.ok(sum.calories > 500 && sum.protein > 20);
    // Ensure excluded allergens never leak into generated weekly plan
    for (const item of items) {
      const food = INDIAN_FOODS.find((f) => f.id === item.foodId);
      assert.ok(!food.allergens.includes("dairy") && !food.allergens.includes("eggs"));
    }
  }

  dietPlannerModule.draftPlan = null;
  dietPlannerModule.activePlanId = null;
  const html = dietPlannerModule.render({
    profile: { uid: "u1", role: "member", name: "Ravi" },
    myMember: { id: "m1", gymGoal: "Fat Loss", initWeight: 72, initHeight: 172, gender: "Male" },
    data: { diet_plans: [] }
  });
  assert.match(html, /Indian Diet Planner/);
  assert.match(html, /Water Intake Tracker/);
  console.log("   ✅ Weekly plan & UI render passed.");
}

runTests();
console.log("🎉 All Phase 5 Diet Planner tests passed!");
