import { describe, expect, it } from "vitest";
import { CART_NUTRIENTS, summarizeCartNutrition } from "../cart-nutrition.js";

describe("购物车营养汇总", () => {
  it("按购物车份数计算单项贡献和整餐合计", () => {
    const result = summarizeCartNutrition([
      { dishId: 1, caloriesKcal: 120, proteinGrams: 8, fatGrams: 4, carbsGrams: 15 },
      { dishId: 2, caloriesKcal: 200, proteinGrams: 12, fatGrams: 6, carbsGrams: 20 }
    ], { 1: 2, 2: 1 });

    expect(result.items[0].nutrients.caloriesKcal).toBe(240);
    expect(result.totals.caloriesKcal.value).toBe(440);
    expect(result.totals.proteinGrams.value).toBe(28);
  });

  it("缺少的营养数据标记为未提供且不计入合计", () => {
    const result = summarizeCartNutrition([{ dishId: 9, caloriesKcal: 80 }], { 9: 1 });

    expect(CART_NUTRIENTS).toHaveLength(4);
    expect(result.items[0].nutrients.proteinGrams).toBeNull();
    expect(result.totals.proteinGrams).toEqual({ value: 0, missingDishes: 1 });
  });
});
