(() => {
  const byId = id => document.getElementById(id);
  const { foods, recipes } = window;
  const ids = Object.keys(foods);
  const categoryOrder = ['野菜', '肉・魚', '卵・乳製品', '大豆製品', '主食', '調味料'];
  const pantryIds = ['oil', 'soy', 'salt', 'sugar', 'miso', 'butter', 'water'];
  const storageKey = 'fridge-partner:v1';
  const number = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 });
  const fmt = value => number.format(value);
  const options = id => {
    const [ , unit, grams ] = foods[id];
    return unit === 'g' ? { g: 1 } : { [unit]: grams, g: 1 };
  };
  const grams = (id, amount, unit) => amount * options(id)[unit];
  const normalize = value => value.normalize('NFKC').toLowerCase().trim();

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      const stock = Object.fromEntries(ids.flatMap(id => {
        const entry = saved?.stock?.[id];
        return entry && Object.hasOwn(options(id), entry.unit) &&
          Number.isFinite(entry.amount) && entry.amount > 0 ? [[id, entry]] : [];
      }));
      return {
        stock, pantry: saved?.pantry ?? true,
        note: typeof saved?.note === 'string' ? saved.note : '',
        shopping: Array.isArray(saved?.shopping) ? saved.shopping : []
      };
    } catch {
      return { stock: {}, pantry: true, note: '', shopping: [] };
    }
  }

  const state = load();
  let filter = 'all';
  let recipeView = 'list';
  let active = null;
  let mealPlan = null;
  const dialog = byId('detail');
  const transferDialog = byId('transfer');
  const transferFood = byId('transfer-food');
  const transferAmount = byId('transfer-amount');
  const transferUnit = byId('transfer-unit');
  let transferItem = null;

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
      byId('save-status').textContent = '';
    } catch {
      byId('save-status').textContent = 'ブラウザに保存できません。この画面を開いている間は使えます。';
    }
  }

  function make(tag, text, className) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function setUnits(select, id, selected) {
    select.replaceChildren(...Object.keys(options(id)).map(unit => new Option(unit, unit)));
    if (selected) select.value = selected;
  }

  function setupFoodEntry(prefix, addItem) {
    const form = byId(prefix + 'add');
    const category = byId(prefix + 'food-category');
    const search = byId(prefix + 'search');
    const food = byId(prefix + 'food');
    const unit = byId(prefix + 'unit');
    const amount = byId(prefix + 'amount');
    const button = form.querySelector('button');

    function syncFood() {
      const previous = food.value;
      const query = normalize(search.value);
      const hits = ids.filter(id => (!category.value || foods[id][7] === category.value) &&
        normalize(foods[id].join(' ')).includes(query));
      food.replaceChildren(...hits.map(id => new Option(foods[id][0], id)));
      if (hits.includes(previous)) food.value = previous;
      food.disabled = unit.disabled = button.disabled = !hits.length;
      if (hits.length) setUnits(unit, food.value);
      else {
        food.add(new Option('該当する食材がありません', ''));
        unit.replaceChildren();
      }
    }

    for (const name of new Set(ids.map(id => foods[id][7]))) category.add(new Option(name, name));
    category.addEventListener('change', syncFood);
    search.addEventListener('input', syncFood);
    search.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (!food.disabled) food.focus();
      }
    });
    food.addEventListener('change', () => setUnits(unit, food.value));
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (food.disabled || !Object.hasOwn(foods, food.value)) return;
      addItem(food.value, amount.valueAsNumber, unit.value);
      amount.value = 1;
    });
    syncFood();
  }

  function available(id) {
    if (id === 'water' || (state.pantry && pantryIds.includes(id))) return Infinity;
    const entry = state.stock[id];
    return entry ? grams(id, entry.amount, entry.unit) : 0;
  }

  function missing(ingredients) {
    return Object.entries(ingredients).filter(([id, required]) => required - available(id) > 0.0001);
  }

  function renderRecipes() {
    if (mealPlan && mealPlan.inventory !== inventorySnapshot()) {
      clearMealPlan('冷蔵庫の在庫が変わりました。最新の在庫で献立を組み直せます。');
    }
    const ranked = recipes.map(recipe => ({ recipe, lacks: missing(recipe[4]) }));
    ranked.sort((a, b) => a.lacks.length - b.lacks.length);
    const counts = { all: ranked.length, ready: 0, one: 0 };
    for (const { lacks } of ranked) {
      if (lacks.length === 0) counts.ready++;
      if (lacks.length === 1) counts.one++;
    }
    for (const count of document.querySelectorAll('[data-filter-count]')) {
      count.textContent = counts[count.dataset.filterCount];
    }
    const matches = ranked.filter(({ lacks }) => filter === 'all' || lacks.length === (filter === 'one' ? 1 : 0));
    byId('result-count').textContent = `${matches.length}品`;
    byId('result-status').textContent = `献立候補は${matches.length}品です。`;
    const cards = matches.map(({ recipe, lacks }) => {
      const [title, category, minutes, servings, , , , photo] = recipe;
      const card = make('article', null, 'card');
      card.dataset.availability = lacks.length === 0 ? 'ready' : lacks.length === 1 ? 'one' : 'missing';
      const status = lacks.length === 0 ? '今すぐ作れる' : `あと${lacks.length}品`;
      const badge = make('span', status, 'badge' + (lacks.length === 0 ? ' ready' : lacks.length === 1 ? ' one' : ''));
      const details = make('button', 'レシピを見る', 'subtle card-open');
      details.type = 'button';
      details.setAttribute('aria-label', title + 'の分量・栄養を見る');
      details.addEventListener('click', () => openRecipe(recipe));
      const meta = make('p', null, 'card-meta');
      meta.append(make('span', category), make('span', `${minutes}分`), make('span', `${servings}人分`));
      if (recipeView === 'photo' && photo) {
        const image = make('img', null, 'recipe-photo');
        image.src = photo;
        image.alt = '';
        image.width = 720;
        image.height = 720;
        image.loading = 'lazy';
        image.decoding = 'async';
        card.append(image);
      }
      card.append(badge, make('h3', title), meta);
      if (lacks.length) {
        const list = make('ul', null, 'missing-list');
        list.append(...lacks.map(([id, need]) => make('li',
          `${foods[id][0]} あと${fmt(need - available(id))}g`)));
        card.append(list);
      }
      card.append(details);
      return card;
    });
    byId('cards').replaceChildren(...(cards.length ? cards : [
      make('p', 'この条件に合う献立はありません。食材を追加するか、絞り込みを変更してください。', 'empty')
    ]));
  }

  function quantityField(id, amount, unit, label) {
    const input = make('input');
    input.type = 'number';
    input.min = '0';
    input.step = 'any';
    input.value = amount;
    input.setAttribute('aria-label', label + 'の量');
    const select = make('select');
    select.setAttribute('aria-label', label + 'の単位');
    setUnits(select, id, unit);
    return { input, select };
  }

  function convert(input, oldFactor, newFactor) {
    if (input.value !== '') {
      input.value = +(input.valueAsNumber * oldFactor / newFactor).toFixed(6);
    }
  }

  function groupedRows(entries, groupOf, renderGroup, last = []) {
    const groups = new Map();
    for (const entry of entries) {
      const group = groupOf(entry);
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(entry.row);
    }
    const ordered = [...new Set([...categoryOrder, ...groups.keys()])].filter(name => !last.includes(name)).concat(last);
    return ordered.filter(name => groups.has(name)).map(name => renderGroup(name, groups.get(name)));
  }

  function renderStock() {
    const entries = Object.entries(state.stock);
    byId('count').textContent = `${entries.length}種類`;
    byId('demo').hidden = entries.length > 0;
    const groupedEntries = entries.map(([id, entry]) => {
      const name = foods[id][0];
      const row = make('div', null, 'stock-row');
      const { input, select } = quantityField(id, entry.amount, entry.unit, name);
      input.min = '0.000001';
      const remove = make('button', '削除');
      remove.type = 'button';
      remove.setAttribute('aria-label', name + 'を削除');
      input.addEventListener('input', () => {
        if (!(input.valueAsNumber > 0)) return;
        entry.amount = input.valueAsNumber;
        save();
        renderRecipes();
      });
      input.addEventListener('blur', () => { input.value = entry.amount; });
      select.addEventListener('change', () => {
        const units = options(id);
        input.value = entry.amount;
        convert(input, units[entry.unit], units[select.value]);
        entry.amount = input.valueAsNumber;
        entry.unit = select.value;
        save();
        renderRecipes();
      });
      remove.addEventListener('click', () => {
        delete state.stock[id];
        save();
        renderStock();
        renderRecipes();
        byId('search').focus();
      });
      row.append(make('span', name), input, select, remove);
      return { id, row };
    });
    const groups = groupedRows(groupedEntries, entry => foods[entry.id][7], (name, rows) => {
      const group = make('section', null, 'stock-group');
      group.append(make('h3', name), ...rows);
      return group;
    });
    byId('stock').replaceChildren(...(groups.length ? groups : [
      make('p', '食材を追加するとここに表示されます。', 'muted')
    ]));
  }

  function updateNutrition() {
    byId('cook-confirm').hidden = true;
    byId('detail-status').textContent = '';
    byId('cooked').disabled = true;
    byId('shop-shortfall').hidden = true;
    active.used = {};
    const totals = [0, 0, 0, 0];
    for (const { id, input, select, warning } of active.rows) {
      if (input.value === '' || !input.validity.valid) {
        byId('nutrition').textContent = 'すべての分量に0以上の数値を入力してください。';
        return;
      }
      const mass = grams(id, input.valueAsNumber, select.value);
      active.used[id] = mass;
      const shortfall = mass - available(id);
      warning.textContent = shortfall > .0001 ? `冷蔵庫の量より約${fmt(shortfall)}g多く使います` : '';
      warning.hidden = !warning.textContent;
      totals.forEach((_, i) => { totals[i] += mass * foods[id][i + 3] / 100; });
    }
    byId('cooked').disabled = !stockChanges().length;
    byId('shop-shortfall').hidden = missing(active.used).length === 0;
    const labels = ['カロリー', 'たんぱく質', '脂質', '炭水化物'];
    const blocks = [['料理全体', 1], ['1人分', active.servings]].map(([title, divisor]) => {
      const section = make('section');
      const grid = make('div', null, 'nutrition-grid');
      totals.forEach((value, i) => {
        const tile = make('div', labels[i]);
        tile.append(make('strong', `約${fmt(value / divisor)} ${i === 0 ? 'kcal' : 'g'}`));
        grid.append(tile);
      });
      section.append(make('h3', title), grid);
      return section;
    });
    byId('nutrition').replaceChildren(...blocks);
  }

  function openRecipe(recipe, servings = recipe[3]) {
    const [title, category, minutes, baseServings, ingredients, instructions, equipment] = recipe;
    active = { servings, rows: [] };
    byId('detail-title').textContent = title;
    byId('detail-meta').textContent = `${category} · 約${minutes}分`;
    byId('steps').textContent = instructions;
    byId('servings').value = servings;
    const rows = Object.entries(ingredients).map(([id, baseMass]) => {
      const mass = +(baseMass * servings / baseServings).toFixed(6);
      const [name, unit, factor] = foods[id];
      const exactCount = Number.isInteger(mass / factor);
      const initialUnit = exactCount ? unit : 'g';
      const { input, select } = quantityField(id, mass / options(id)[initialUnit], initialUnit, name);
      const warning = make('small');
      const row = make('div', null, 'portion-row');
      let priorUnit = initialUnit;
      input.addEventListener('input', updateNutrition);
      select.addEventListener('change', () => {
        convert(input, options(id)[priorUnit], options(id)[select.value]);
        priorUnit = select.value;
        updateNutrition();
      });
      active.rows.push({ id, input, select, warning });
      row.append(make('span', name), input, select, warning);
      return row;
    });
    byId('portions').replaceChildren(...rows);
    byId('equipment').replaceChildren(...equipment.map(name => make('li', name)));
    updateNutrition();
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  byId('servings').addEventListener('change', event => {
    const field = event.target;
    if (!field.validity.valid || field.value === '') {
      field.value = active.servings;
      return;
    }
    const servings = field.valueAsNumber;
    for (const { input } of active.rows) {
      if (input.value !== '') input.value = +(input.valueAsNumber * servings / active.servings).toFixed(6);
    }
    active.servings = servings;
    updateNutrition();
  });
  byId('pantry').checked = state.pantry;
  byId('pantry').addEventListener('change', event => {
    state.pantry = event.target.checked;
    save();
    renderRecipes();
  });
  byId('demo').addEventListener('click', () => {
    Object.assign(state.stock, {
      egg: { amount: 2, unit: '個' }, cabbage: { amount: .5, unit: '玉' }, pork: { amount: 150, unit: 'g' }
    });
    save();
    renderStock();
    renderRecipes();
  });
  document.querySelectorAll('[data-filter]').forEach(button => {
    button.addEventListener('click', () => {
      filter = button.dataset.filter;
      document.querySelectorAll('[data-filter]').forEach(item =>
        item.setAttribute('aria-pressed', String(item === button)));
      renderRecipes();
    });
  });

  function stockChanges() {
    return Object.entries(active.used).flatMap(([id, used]) => {
      const entry = state.stock[id];
      if (!entry || used <= 0) return [];
      const consumed = Math.min(entry.amount, used / options(id)[entry.unit]);
      return [{ id, consumed, remaining: entry.amount - consumed, unit: entry.unit }];
    });
  }

  function shoppingName(item) {
    if (!item.food) return item.text;
    return foods[item.food][0] + (item.unit ? ' ' + fmt(item.amount) + item.unit : ' 約' + fmt(item.grams) + 'g');
  }

  function updateShoppingCount() {
    const pending = state.shopping.filter(item => !item.done && !item.transferred).length;
    byId('shopping-count').textContent = '残り ' + pending + '件';
  }

  function renderShopping(focusItem) {
    updateShoppingCount();
    let nextFocus;
    const entries = state.shopping.map((item, index) => {
      const row = make('li');
      const name = shoppingName(item);
      const actions = make('div', null, 'shopping-actions');
      if (item.transferred) {
        row.append(make('span', name));
        actions.append(make('span', '冷蔵庫に登録済み', 'muted'));
      } else {
        const check = make('input');
        check.type = 'checkbox';
        check.checked = item.done;
        if (item === focusItem) nextFocus = check;
        const label = make('label', null, 'check');
        label.append(check, make('span', name));
        check.addEventListener('change', () => {
          item.done = check.checked;
          save();
          renderShopping(item);
        });
        const transfer = make('button', '冷蔵庫に入れる', 'subtle');
        transfer.type = 'button';
        transfer.setAttribute('aria-label', name + 'を冷蔵庫に入れる');
        transfer.addEventListener('click', () => openTransfer(item));
        row.append(label);
        actions.append(transfer);
      }
      const remove = make('button', '削除', 'subtle');
      remove.type = 'button';
      remove.setAttribute('aria-label', name + 'を削除');
      remove.addEventListener('click', () => {
        state.shopping.splice(index, 1);
        save();
        renderShopping();
        byId('shopping-text').focus();
      });
      actions.append(remove);
      row.append(actions);
      return { item, row };
    });
    const groups = groupedRows(entries, ({ item }) => {
      if (item.done || item.transferred) return 'チェック済み';
      const id = item.food ?? ids.find(id => normalize(foods[id][0]) === normalize(item.text ?? ''));
      return id ? foods[id][7] : 'その他';
    }, (name, rows) => {
      const group = make('section', null, 'shopping-group');
      const list = make('ul');
      list.append(...rows);
      group.append(make('h3', name), list);
      return group;
    }, ['チェック済み']);
    byId('shopping-list').replaceChildren(...(groups.length ? groups : [
      make('p', '買うものはまだありません。', 'muted')
    ]));
    nextFocus?.focus({ preventScroll: true });
  }

  function addStock(id, amount, unit) {
    const entry = state.stock[id];
    const total = amount + (entry ? grams(id, entry.amount, entry.unit) / options(id)[unit] : 0);
    state.stock[id] = { amount: total, unit };
  }

  function openTransfer(item) {
    transferItem = item;
    byId('transfer-source').textContent = shoppingName(item);
    const nameMatch = ids.find(id => normalize(foods[id][0]) === normalize(item.text ?? ''));
    const id = item.food ?? nameMatch ?? '';
    transferFood.value = id;
    transferFood.disabled = Boolean(id);
    byId('transfer-food-field').hidden = Boolean(id);
    if (id) {
      setUnits(transferUnit, id, item.food ? item.unit ?? 'g' : foods[id][1]);
      transferAmount.value = item.food ? item.amount ?? +item.grams.toFixed(6) : 1;
    } else {
      transferUnit.replaceChildren();
      transferAmount.value = 1;
    }
    transferUnit.dataset.previous = transferUnit.value;
    transferDialog.showModal();
  }

  transferFood.add(new Option('食材を選ぶ', ''));
  for (const id of ids) transferFood.add(new Option(foods[id][0], id));
  transferFood.addEventListener('change', () => {
    if (transferFood.value) setUnits(transferUnit, transferFood.value);
    else transferUnit.replaceChildren();
    transferUnit.dataset.previous = transferUnit.value;
  });
  transferUnit.addEventListener('change', () => {
    const factors = options(transferFood.value);
    const previous = transferUnit.dataset.previous;
    if (previous) convert(transferAmount, factors[previous], factors[transferUnit.value]);
    transferUnit.dataset.previous = transferUnit.value;
  });
  byId('transfer-form').addEventListener('submit', event => {
    event.preventDefault();
    const item = transferItem;
    const id = transferFood.value;
    const amount = transferAmount.valueAsNumber;
    const unit = transferUnit.value;
    if (!item || item.transferred || !Object.hasOwn(foods, id) ||
        !Object.hasOwn(options(id), unit) || !Number.isFinite(amount) || amount <= 0) return;
    addStock(id, amount, unit);
    Object.assign(item, { food: id, amount, unit, grams: grams(id, amount, unit), done: true, transferred: true });
    transferItem = null;
    save();
    transferDialog.close();
    renderShopping();
    renderStock();
    renderRecipes();
    const status = byId('shopping-status');
    status.textContent = foods[id][0] + ' ' + fmt(amount) + unit + 'を冷蔵庫に入れました。';
    status.setAttribute('tabindex', '-1');
    status.focus();
  });

  byId('fridge-note').value = state.note;
  byId('fridge-note').addEventListener('input', event => {
    state.note = event.target.value;
    save();
  });

  byId('shopping-form').addEventListener('submit', event => {
    event.preventDefault();
    const input = byId('shopping-text');
    const value = input.value.trim();
    if (!value) return;
    state.shopping.push({ text: value, done: false });
    save();
    renderShopping();
    input.value = '';
  });

  function addShoppingAmounts(shortages) {
    for (const [id, amount] of shortages) {
      const item = state.shopping.find(entry => entry.food === id && !entry.done);
      if (item && amount > item.grams) {
        item.grams = amount;
        if (item.unit) item.amount = amount / options(id)[item.unit];
      }
      if (!item) state.shopping.push({ food: id, grams: amount, done: false });
    }
    save();
    renderShopping();
  }

  byId('shop-shortfall').addEventListener('click', () => {
    addShoppingAmounts(missing(active.used).map(([id, required]) => [id, required - available(id)]));
    byId('detail-status').textContent = '不足分をおつかいメモに入れました。同じ食材は多い方の量を残します。';
  });

  byId('cooked').addEventListener('click', () => {
    const items = stockChanges().map(({ id, consumed, remaining, unit }) =>
      make('li', foods[id][0] + ' −' + fmt(consumed) + unit + '（残り ' + fmt(remaining) + unit + '）'));
    byId('cook-amounts').replaceChildren(...items);
    byId('cook-confirm').hidden = false;
    byId('apply-cooked').focus();
  });

  byId('cancel-cooked').addEventListener('click', () => {
    byId('cook-confirm').hidden = true;
    byId('cooked').focus();
  });

  byId('apply-cooked').addEventListener('click', () => {
    if (byId('cook-confirm').hidden) return;
    byId('cook-confirm').hidden = true;
    for (const { id, remaining } of stockChanges()) {
      if (remaining <= 0.000001) delete state.stock[id];
      else state.stock[id].amount = +remaining.toPrecision(12);
    }
    save();
    renderStock();
    renderRecipes();
    dialog.close();
    byId('cooking-status').textContent = '使った分を冷蔵庫の在庫から減らしました。';
    byId('recipe-title').setAttribute('tabindex', '-1');
    byId('recipe-title').focus();
  });

  function inventorySnapshot() {
    return JSON.stringify([state.pantry, state.stock]);
  }

  function clearMealPlan(message) {
    mealPlan = null;
    byId('plan-results').hidden = true;
    byId('plan-results').replaceChildren();
    byId('plan-status').textContent = message;
  }

  function createMealPlan(settings, prefix = [], excludeMain) {
    const { days, used } = window.fridgePlanner.build({
      ...settings, recipes, available, prefix, excludeMain,
      usesStock: id => foods[id][7] !== '調味料'
    });
    return { days, used, settings, inventory: inventorySnapshot() };
  }

  function planAmount(id, grams) {
    const { unit } = state.stock[id] ?? { unit: 'g' };
    const amount = grams / options(id)[unit];
    return fmt(amount) + unit;
  }

  function renderMealPlan(focusDay) {
    const { days, used, settings } = mealPlan;
    const status = byId('plan-status');
    status.textContent = days.length === settings.days
      ? `${settings.people}人分で${days.length}日分の候補を組みました。`
      : `この条件で組めたのは${days.length}日分です。日数・品数・買い足しの条件を調整できます。`;

    const dayCards = days.map((recipesForDay, day) => {
      const section = make('section', null, 'plan-day');
      const list = make('ul');
      for (const recipe of recipesForDay) {
        const row = make('li');
        const open = make('button', recipe[0], 'plan-recipe');
        open.type = 'button';
        open.addEventListener('click', () => openRecipe(recipe, settings.people));
        row.append(open, make('span', recipe[2] + '分', 'muted'));
        list.append(row);
      }
      const replace = make('button', 'メインを変更', 'subtle');
      replace.type = 'button';
      replace.setAttribute('aria-label', (day + 1) + '日目のメインを変更');
      replace.addEventListener('click', () => {
        const alternative = createMealPlan(settings, days.slice(0, day), recipesForDay[0]);
        if (alternative.days.length < days.length) {
          status.textContent = 'この条件で入れ替えられるメインが見つかりませんでした。';
          return;
        }
        mealPlan = alternative;
        renderMealPlan(day);
      });
      if (focusDay === day) replace.setAttribute('data-plan-focus', '');
      section.append(make('h3', (day + 1) + '日目'), list, replace);
      return section;
    });

    const shortages = missing(used).map(([id, need]) => [id, need - available(id)]);
    const shopping = make('section', null, 'plan-summary');
    shopping.append(make('h3', '買い足し'));
    if (shortages.length) {
      const list = make('ul');
      list.append(...shortages.map(([id, amount]) => make('li', foods[id][0] + ' 約' + fmt(amount) + 'g')));
      const add = make('button', 'おつかいメモに追加', 'subtle');
      add.type = 'button';
      add.addEventListener('click', () => {
        addShoppingAmounts(shortages);
        status.textContent = '期間全体の不足分をおつかいメモに追加しました。';
      });
      shopping.append(list, add);
    } else {
      shopping.append(make('p', '買い足しはありません。', 'muted'));
    }

    const remainder = make('details', null, 'plan-summary');
    remainder.append(make('summary', '使う量と残る量'));
    const usageList = make('ul');
    for (const [id, required] of Object.entries(used)) {
      const total = available(id);
      if (!Number.isFinite(total) || total <= 0) continue;
      const consumed = Math.min(required, total);
      usageList.append(make('li', foods[id][0] + ' ' + planAmount(id, consumed) + '使う・' +
        planAmount(id, total - consumed) + '残る'));
    }
    remainder.append(usageList.children.length ? usageList : make('p', '使う在庫はありません。', 'muted'));

    const result = byId('plan-results');
    result.replaceChildren(...dayCards, shopping, remainder);
    result.hidden = false;
    result.querySelector('[data-plan-focus]')?.focus({ preventScroll: true });
  }

  byId('plan-form').addEventListener('input', () => {
    if (mealPlan) clearMealPlan('条件を変更しました。「献立を組む」を押すと更新できます。');
  });
  byId('plan-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!Object.keys(state.stock).length) {
      clearMealPlan('冷蔵庫メモに食材を登録すると、使い切る献立を組めます。');
      return;
    }
    const shopping = byId('plan-shopping').value;
    const settings = {
      days: byId('plan-days').valueAsNumber,
      people: byId('plan-people').valueAsNumber,
      dishes: Number(byId('plan-dishes').value),
      maxMissing: shopping === 'any' ? Infinity : Number(shopping)
    };
    mealPlan = createMealPlan(settings);
    if (!mealPlan.days.length) {
      clearMealPlan('この条件で組める献立が見つかりませんでした。品数を減らすか、買い足しの条件を調整できます。');
      return;
    }
    renderMealPlan();
  });

  renderShopping();

  const viewButtons = [...document.querySelectorAll('[data-recipe-view]')];
  for (const button of viewButtons) {
    button.addEventListener('click', () => {
      recipeView = button.dataset.recipeView;
      for (const control of viewButtons) {
        control.setAttribute('aria-pressed', String(control === button));
      }
      renderRecipes();
    });
  }

  setupFoodEntry('', (id, amount, unit) => {
    addStock(id, amount, unit);
    save();
    renderStock();
    renderRecipes();
  });

  setupFoodEntry('shop-', (id, amount, unit) => {
    const item = state.shopping.find(entry => entry.food === id && !entry.done);
    const total = amount + (item ? item.grams / options(id)[unit] : 0);
    const next = { food: id, grams: grams(id, total, unit), amount: total, unit, done: false };
    if (item) Object.assign(item, next);
    else state.shopping.push(next);
    save();
    renderShopping();
    byId('shopping-status').textContent = foods[id][0] + ' ' + fmt(amount) + unit + 'を追加しました。';
  });

  const pages = [...document.querySelectorAll('[data-page]')];
  const pageLinks = [...document.querySelectorAll('[data-page-link]')];
  function showPage() {
    const current = pages.find(page => '#' + page.id === location.hash) ?? pages[0];
    for (const page of pages) page.hidden = page !== current;
    for (const link of pageLinks) {
      if (link.hash === '#' + current.id) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }
  function updateScrollEdge() {
    document.documentElement.toggleAttribute('data-at-scroll-top', window.scrollY <= 1);
  }

  window.addEventListener('scroll', updateScrollEdge, { passive: true });
  window.addEventListener('pageshow', updateScrollEdge);
  updateScrollEdge();

  window.addEventListener('hashchange', () => {
    showPage();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  showPage();
  renderStock();
  renderRecipes();
})();
