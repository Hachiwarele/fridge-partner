(() => {
  const slots = [['主菜', '主食'], ['副菜'], ['汁物']];
  const epsilon = 0.0001;
  const beamWidth = 24;

  function build({ recipes, available, usesStock, people, days, dishes, maxMissing, prefix = [], excludeMain }) {
    const recipeOrder = new Map(recipes.map((recipe, index) => [recipe, index]));
    const choices = slots.slice(0, dishes).map(types => recipes
      .filter(recipe => types.includes(recipe[1]))
      .map(recipe => ({
        recipe,
        ingredients: Object.entries(recipe[4]).map(([id, grams]) => [id, grams * people / recipe[3]])
      })));

    function extend(plan, choice) {
      const used = { ...plan.used };
      let missingCount = plan.missingCount;
      let missingMass = plan.missingMass;
      let stockScore = plan.stockScore;

      for (const [id, grams] of choice.ingredients) {
        const before = used[id] ?? 0;
        const after = before + grams;
        const inStock = available(id);
        used[id] = after;
        if (after - inStock > epsilon && before - inStock <= epsilon) missingCount++;
        if (missingCount > maxMissing) return null;
        missingMass += Math.max(0, after - inStock) - Math.max(0, before - inStock);
        if (inStock > 0 && Number.isFinite(inStock) && usesStock(id)) {
          const consumed = Math.min(after, inStock) - Math.min(before, inStock);
          stockScore += consumed / inStock + consumed / 400;
        }
      }
      return { selected: [...plan.selected, choice.recipe], used, missingCount, missingMass, stockScore };
    }

    function rank(a, b) {
      const score = plan => plan.stockScore - 0.6 * plan.missingCount - plan.missingMass / 900;
      const difference = maxMissing === Infinity ? b.stockScore - a.stockScore : score(b) - score(a);
      return difference || a.missingCount - b.missingCount || a.missingMass - b.missingMass;
    }

    let initial = { selected: [], used: {}, missingCount: 0, missingMass: 0, stockScore: 0 };
    for (const [index, recipe] of prefix.flat().entries()) {
      const choice = choices[index % dishes].find(item => item.recipe === recipe);
      if (!choice || !(initial = extend(initial, choice))) return { days: [], used: {} };
    }

    let complete = initial;
    let beam = [initial];
    for (let day = prefix.length; day < days; day++) {
      for (const [slot, options] of choices.entries()) {
        const next = [];
        for (const plan of beam) {
          for (const choice of options) {
            if (plan.selected.includes(choice.recipe)) continue;
            if (day === prefix.length && slot === 0 && choice.recipe === excludeMain) continue;
            const extended = extend(plan, choice);
            if (extended) next.push(extended);
          }
        }
        const distinct = new Set();
        beam = [];
        for (const candidate of next.sort(rank)) {
          const key = candidate.selected.map(recipe => recipeOrder.get(recipe)).sort((a, b) => a - b).join(',');
          if (distinct.has(key)) continue;
          distinct.add(key);
          beam.push(candidate);
          if (beam.length === beamWidth) break;
        }
        if (!beam.length) break;
      }
      if (!beam.length) break;
      complete = beam[0];
    }

    const plannedDays = [];
    for (let start = 0; start < complete.selected.length; start += dishes) {
      plannedDays.push(complete.selected.slice(start, start + dishes));
    }
    return { days: plannedDays, used: complete.used };
  }

  window.fridgePlanner = { build };
})();
