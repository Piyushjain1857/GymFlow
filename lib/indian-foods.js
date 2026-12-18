// Curated Indian food nutrition dataset (per standard household serving) &
// deterministic BMR / TDEE / macro / meal-planning engine.
// Values are grounded in ICMR-NIN / USDA FoodData Central standard references.

export const INDIAN_FOODS = [
  {
    id: "roti_wheat",
    name: "Whole Wheat Roti (1 medium, 35g)",
    servingLabel: "1 roti (35g)",
    grams: 35,
    calories: 105,
    protein: 3.5,
    carbs: 21,
    fat: 0.7,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: ["gluten"],
    mealSlots: ["lunch", "dinner"],
    substitutes: ["rice_cooked", "idli_steamed", "oats_plain"]
  },
  {
    id: "rice_cooked",
    name: "Steamed Rice (1 cup cooked, 150g)",
    servingLabel: "1 cup (150g)",
    grams: 150,
    calories: 195,
    protein: 4.0,
    carbs: 42,
    fat: 0.4,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: [],
    mealSlots: ["lunch", "dinner"],
    substitutes: ["roti_wheat", "oats_plain", "poha_veg"]
  },
  {
    id: "dal_toor_moong",
    name: "Cooked Dal / Lentils (1 katori, 150g)",
    servingLabel: "1 katori (150g)",
    grams: 150,
    calories: 165,
    protein: 9.0,
    carbs: 25,
    fat: 2.8,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: [],
    mealSlots: ["lunch", "dinner"],
    substitutes: ["soya_chunks", "paneer_lowfat", "sprouts_chana"]
  },
  {
    id: "paneer_lowfat",
    name: "Paneer (100g)",
    servingLabel: "100g",
    grams: 100,
    calories: 265,
    protein: 18.0,
    carbs: 3.5,
    fat: 20.0,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: ["dairy"],
    mealSlots: ["lunch", "dinner", "snack"],
    substitutes: ["soya_chunks", "eggs_boiled", "chicken_breast"]
  },
  {
    id: "milk_toned",
    name: "Toned Milk (1 glass, 250ml)",
    servingLabel: "250ml glass",
    grams: 250,
    calories: 150,
    protein: 8.0,
    carbs: 12.0,
    fat: 7.5,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: ["dairy"],
    mealSlots: ["breakfast", "snack"],
    substitutes: ["curd_dahi", "oats_plain"]
  },
  {
    id: "curd_dahi",
    name: "Curd / Dahi (1 katori, 150g)",
    servingLabel: "1 katori (150g)",
    grams: 150,
    calories: 98,
    protein: 5.5,
    carbs: 7.0,
    fat: 5.0,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: ["dairy"],
    mealSlots: ["lunch", "snack", "breakfast"],
    substitutes: ["sprouts_chana", "dal_toor_moong"]
  },
  {
    id: "eggs_boiled",
    name: "Boiled Whole Eggs (2 large, 100g)",
    servingLabel: "2 eggs (100g)",
    grams: 100,
    calories: 155,
    protein: 13.0,
    carbs: 1.1,
    fat: 11.0,
    dietTypes: ["eggetarian", "non-veg"],
    allergens: ["eggs"],
    mealSlots: ["breakfast", "snack", "dinner"],
    substitutes: ["paneer_lowfat", "soya_chunks", "sprouts_chana"]
  },
  {
    id: "chicken_breast",
    name: "Grilled Chicken Breast (150g cooked)",
    servingLabel: "150g cooked",
    grams: 150,
    calories: 248,
    protein: 45.0,
    carbs: 0,
    fat: 5.5,
    dietTypes: ["non-veg"],
    allergens: [],
    mealSlots: ["lunch", "dinner"],
    substitutes: ["paneer_lowfat", "soya_chunks", "eggs_boiled"]
  },
  {
    id: "soya_chunks",
    name: "Soybean / Soya Chunks (50g dry, boiled)",
    servingLabel: "50g dry",
    grams: 50,
    calories: 172,
    protein: 26.0,
    carbs: 16.5,
    fat: 0.3,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: ["soy"],
    mealSlots: ["lunch", "dinner", "snack"],
    substitutes: ["paneer_lowfat", "dal_toor_moong", "chicken_breast"]
  },
  {
    id: "oats_plain",
    name: "Rolled Oats (50g dry)",
    servingLabel: "50g dry",
    grams: 50,
    calories: 190,
    protein: 6.5,
    carbs: 33.5,
    fat: 3.5,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: ["gluten"],
    mealSlots: ["breakfast", "snack"],
    substitutes: ["poha_veg", "idli_steamed", "rice_cooked"]
  },
  {
    id: "poha_veg",
    name: "Vegetable Poha (1 plate, 180g)",
    servingLabel: "1 plate (180g)",
    grams: 180,
    calories: 250,
    protein: 4.8,
    carbs: 45.0,
    fat: 5.5,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: [],
    mealSlots: ["breakfast", "snack"],
    substitutes: ["oats_plain", "idli_steamed"]
  },
  {
    id: "idli_steamed",
    name: "Steamed Idli (3 pieces, 120g)",
    servingLabel: "3 idlis (120g)",
    grams: 120,
    calories: 180,
    protein: 5.0,
    carbs: 36.0,
    fat: 1.0,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: [],
    mealSlots: ["breakfast", "dinner"],
    substitutes: ["poha_veg", "oats_plain", "roti_wheat"]
  },
  {
    id: "sprouts_chana",
    name: "Mixed Sprouts / Boiled Chana (100g)",
    servingLabel: "1 bowl (100g)",
    grams: 100,
    calories: 140,
    protein: 8.5,
    carbs: 22.0,
    fat: 2.0,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: [],
    mealSlots: ["breakfast", "snack"],
    substitutes: ["curd_dahi", "nuts_almonds", "eggs_boiled"]
  },
  {
    id: "fruit_banana_apple",
    name: "Fresh Fruit (1 medium Banana / Apple, 130g)",
    servingLabel: "1 medium fruit (130g)",
    grams: 130,
    calories: 95,
    protein: 1.0,
    carbs: 24.0,
    fat: 0.3,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: [],
    mealSlots: ["breakfast", "snack"],
    substitutes: ["sprouts_chana"]
  },
  {
    id: "veg_sabzi",
    name: "Mixed Seasonal Vegetables / Palak Sabzi (150g)",
    servingLabel: "1 katori (150g)",
    grams: 150,
    calories: 110,
    protein: 3.5,
    carbs: 14.0,
    fat: 4.5,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: [],
    mealSlots: ["lunch", "dinner"],
    substitutes: ["dal_toor_moong"]
  },
  {
    id: "nuts_almonds",
    name: "Mixed Nuts — Almonds & Walnuts (25g)",
    servingLabel: "25g (~18 almonds)",
    grams: 25,
    calories: 155,
    protein: 5.0,
    carbs: 4.5,
    fat: 13.5,
    dietTypes: ["veg", "eggetarian", "non-veg"],
    allergens: ["nuts"],
    mealSlots: ["breakfast", "snack"],
    substitutes: ["sprouts_chana", "curd_dahi", "fruit_banana_apple"]
  }
];

export const ALLERGEN_OPTIONS = [
  { id: "dairy", label: "Dairy (Milk, Paneer, Curd)" },
  { id: "nuts", label: "Nuts & Peanuts" },
  { id: "soy", label: "Soy / Soya Chunks" },
  { id: "gluten", label: "Gluten (Wheat Roti, Oats)" },
  { id: "eggs", label: "Eggs" }
];

export const ACTIVITY_MULTIPLIERS = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725
};

export function calculateNutritionTargets({
  weightKg = 70,
  heightCm = 170,
  age = 28,
  gender = "Male",
  activityLevel = "moderate",
  goal = "maintenance"
} = {}) {
  const w = Math.max(35, Math.min(220, Number(weightKg) || 70));
  const h = Math.max(120, Math.min(230, Number(heightCm) || 170));
  const a = Math.max(16, Math.min(85, Number(age) || 28));
  const isFemale = String(gender || "").toLowerCase() === "female";

  // Mifflin-St Jeor BMR
  const bmr = 10 * w + 6.25 * h - 5 * a + (isFemale ? -161 : 5);
  const multiplier = ACTIVITY_MULTIPLIERS[activityLevel] || ACTIVITY_MULTIPLIERS.moderate;
  const tdee = Math.round(bmr * multiplier);

  const normalizedGoal = String(goal || "maintenance").toLowerCase();
  let adjustment = 0;
  if (normalizedGoal === "fat_loss" || normalizedGoal === "weight_loss") adjustment = -400;
  else if (normalizedGoal === "muscle_gain" || normalizedGoal === "bulking") adjustment = 300;

  const safetyFloor = isFemale ? 1200 : 1400;
  const targetCalories = Math.max(safetyFloor, Math.round((tdee + adjustment) / 10) * 10);

  const proteinPerKg = normalizedGoal === "muscle_gain" || normalizedGoal === "fat_loss" ? 1.6 : 1.2;
  const proteinGrams = Math.round(w * proteinPerKg);
  const fatCalories = Math.round(targetCalories * 0.25);
  const fatGrams = Math.round(fatCalories / 9);
  const remainingCalories = Math.max(200, targetCalories - proteinGrams * 4 - fatGrams * 9);
  const carbGrams = Math.round(remainingCalories / 4);
  const waterMl = Math.max(2200, Math.round((w * 35) / 100) * 100);

  return {
    bmr: Math.round(bmr),
    tdee,
    calories: targetCalories,
    protein: proteinGrams,
    carbs: carbGrams,
    fat: fatGrams,
    waterMl
  };
}

export function filterFoodsByPreferences({ foods = INDIAN_FOODS, dietType = "veg", allergies = [] } = {}) {
  const allergySet = new Set((allergies || []).map((a) => String(a).toLowerCase()));
  const normalizedDiet = String(dietType || "veg").toLowerCase();

  return foods.filter((food) => {
    if (!food.dietTypes.includes(normalizedDiet)) return false;
    if ((food.allergens || []).some((al) => allergySet.has(al.toLowerCase()))) return false;
    return true;
  });
}

export function findSubstitutions(foodId, preferences = {}, foods = INDIAN_FOODS) {
  const source = foods.find((f) => f.id === foodId);
  const allowed = filterFoodsByPreferences({ foods, ...preferences });
  if (!source) return allowed.slice(0, 4);

  const direct = (source.substitutes || [])
    .map((id) => allowed.find((f) => f.id === id))
    .filter(Boolean);
  if (direct.length) return direct;

  return allowed
    .filter((f) => f.id !== foodId && f.mealSlots.some((s) => source.mealSlots.includes(s)))
    .slice(0, 4);
}

export function sumMealItems(items = []) {
  return items.reduce(
    (acc, item) => {
      const qty = Math.max(0.5, Number(item.qty || 1));
      return {
        calories: Math.round(acc.calories + Number(item.calories || 0) * qty),
        protein: Math.round((acc.protein + Number(item.protein || 0) * qty) * 10) / 10,
        carbs: Math.round((acc.carbs + Number(item.carbs || 0) * qty) * 10) / 10,
        fat: Math.round((acc.fat + Number(item.fat || 0) * qty) * 10) / 10
      };
    },
    { calories: 0, protein: 0, carbs: 0, fat: 0 }
  );
}

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function buildDeterministicWeeklyPlan({ preferences = {}, targets, foods = INDIAN_FOODS } = {}) {
  const allowed = filterFoodsByPreferences({ foods, ...preferences });
  const bySlot = (slot) => {
    const matches = allowed.filter((f) => f.mealSlots.includes(slot));
    return matches.length ? matches : allowed;
  };

  const bfPool = bySlot("breakfast");
  const lunchPool = bySlot("lunch");
  const dinnerPool = bySlot("dinner");
  const snackPool = bySlot("snack");

  const pick = (pool, idx, qty = 1) => {
    if (!pool.length) return null;
    const f = pool[idx % pool.length];
    return { foodId: f.id, name: f.name, qty, calories: f.calories, protein: f.protein, carbs: f.carbs, fat: f.fat };
  };

  const highProteinScale = (targets?.calories || 2000) >= 2400 ? 2 : 1;
  const days = {};

  WEEKDAYS.forEach((day, dIdx) => {
    const breakfast = [pick(bfPool, dIdx, 1), pick(bfPool, dIdx + 2, 1)].filter(Boolean);
    const lunch = [pick(lunchPool, dIdx, highProteinScale), pick(lunchPool, dIdx + 1, 1), pick(lunchPool, dIdx + 3, 1)].filter(Boolean);
    const dinner = [pick(dinnerPool, dIdx + 1, highProteinScale), pick(dinnerPool, dIdx + 2, 1)].filter(Boolean);
    const snack = [pick(snackPool, dIdx, 1), pick(snackPool, dIdx + 1, 1)].filter(Boolean);
    days[day] = { breakfast, lunch, dinner, snack };
  });

  return days;
}
