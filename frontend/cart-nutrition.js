export const CART_NUTRIENTS = Object.freeze([
  { key: "caloriesKcal", label: "热量", unit: "千卡" },
  { key: "proteinGrams", label: "蛋白质", unit: "克" },
  { key: "fatGrams", label: "脂肪", unit: "克" },
  { key: "carbsGrams", label: "碳水", unit: "克" }
]);

function nutritionValue(dish, key) {
  const raw = dish?.[key];
  if (raw == null || raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function summarizeCartNutrition(dishes, cart) {
  const byId = new Map((dishes || []).map(dish => [String(dish.dishId), dish]));
  const totals = Object.fromEntries(CART_NUTRIENTS.map(({ key }) => [key, { value: 0, missingDishes: 0 }]));
  const items = Object.entries(cart || {}).map(([dishId, quantity]) => {
    const dish = byId.get(String(dishId));
    const count = Math.max(0, Number(quantity) || 0);
    const nutrients = {};
    for (const { key } of CART_NUTRIENTS) {
      const perServing = nutritionValue(dish, key);
      if (perServing == null) {
        nutrients[key] = null;
        totals[key].missingDishes += 1;
      } else {
        nutrients[key] = perServing * count;
        totals[key].value += nutrients[key];
      }
    }
    return { dish, dishId, quantity: count, nutrients };
  });
  return { items, totals };
}
