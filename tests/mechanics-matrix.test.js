// Комбинации механик и сложные случаи, которых не видят точечные тесты.
//
// Каждый тест здесь — отдельная комбинация (а не вариация одного сценария):
// ручной «Факт» × отсчёт, × снежинка/папка, × смена «Конца», × добавление/
// удаление/слияние, × суточный сброс («проспанная» граница), × перезагрузка,
// × простой, × «Сброс»/«Обновить», × правка целей. Проверяются свойства,
// которые не должны зависеть от пути (метаморфические), и сохранение времени:
// сумма положительных «Осталось» включённых задач = реально доступное время.
//
// Всё выполняется через sim.js — настоящими кликами и вводом, а не вызовами
// моделей.
"use strict";

const test = require("node:test");
const { after } = require("node:test");
const assert = require("node:assert/strict");
const S = require("./sim.js");
const { closeAll, hhmm } = require("./harness.js");

after(closeAll);

const { MIN, HOUR } = S;
const near = (a, b, eps = 1.5) => Math.abs(a - b) <= eps;
const assertRems = (actual, expected, message, eps = 1.5) => {
  assert.equal(actual.length, expected.length, message);
  actual.forEach((v, i) => assert.ok(near(v, expected[i], eps), `${message}: [${i}] ${v} ≠ ${expected[i]} (все: ${actual})`));
};
const conserved = (ctx, message, eps = 2) =>
  assert.ok(near(S.sumPositive(ctx), S.R(ctx), eps), `${message}: Σ остатков ${Math.round(S.sumPositive(ctx))} ≠ доступное ${Math.round(S.R(ctx))}`);

// =====================================================================
//  A. Ручной «Факт»: путь не важен, действие монотонно
// =====================================================================

test("A1. шумная история правок Факта даёт то же, что прямой ввод (разные веса, пауза посреди пути)", () => {
  const scenes = [
    { weights: [1, 1], hours: 2 },
    { weights: [3, 1, 1], hours: 5 },
    { weights: [1, 2, 3, 4], hours: 7 },
    { weights: [5, 1], hours: 3 },
  ];
  scenes.forEach(({ weights, hours }, k) => {
    const rand = S.rng(100 + k);
    const final = weights.map(() => Math.floor(rand() * 2 * HOUR));

    const direct = S.build({ weights, hours });
    direct.timers.forEach((t, i) => S.enterFact(direct.ctx, t, final[i]));
    const expected = S.rems(direct.ctx);
    direct.ctx.close();

    const noisy = S.build({ weights, hours });
    for (let round = 0; round < 3; round++) {
      noisy.timers.forEach(t => S.enterFact(noisy.ctx, t, Math.floor(rand() * 4 * HOUR)));
      if (round === 1) {
        S.track(noisy.ctx, noisy.timers[0]);
        S.track(noisy.ctx, noisy.timers[0]); // старт и сразу пауза: время не шло
      }
    }
    noisy.timers.forEach((t, i) => S.enterFact(noisy.ctx, t, final[i]));
    assertRems(S.rems(noisy.ctx), expected, `сцена ${k}`);
    noisy.ctx.close();
  });
});

test("A2. рост Факта у одной задачи: её остаток не растёт, остальные не убывают (при уже набранных фактах у других)", () => {
  const rand = S.rng(7);
  for (let k = 0; k < 6; k++) {
    const n = 2 + (k % 3);
    const { ctx, timers } = S.build({ weights: Array.from({ length: n }, (_, i) => 1 + ((i + k) % 3)), hours: 8 });
    timers.slice(1).forEach(t => S.enterFact(ctx, t, Math.floor(rand() * HOUR))); // сумма всех Фактов остаётся меньше доступного времени
    const [x, ...others] = timers;
    let prev = S.rems(ctx);
    for (let v = 0; v <= 3 * HOUR; v += 25 * MIN) {
      S.enterFact(ctx, x, v);
      const now = S.rems(ctx);
      if (v > 0) {
        assert.ok(now[0] <= prev[0] + 1, `сцена ${k}, Факт ${v}: остаток X вырос ${prev[0]} → ${now[0]}`);
        others.forEach((_, i) => assert.ok(now[i + 1] >= prev[i + 1] - 1, `сцена ${k}, Факт ${v}: остаток #${i + 1} упал ${prev[i + 1]} → ${now[i + 1]}`));
      }
      prev = now;
    }
    ctx.close();
  }
});

test("A3. большой Факт одной задачи и возврат к нулю — все остатки как в начале", () => {
  for (const weights of [[1, 1, 1], [4, 1], [1, 1, 2, 6]]) {
    const { ctx, timers } = S.build({ weights, hours: 6 });
    const start = S.rems(ctx);
    const sum = weights.reduce((a, b) => a + b, 0);
    const share = (weights[0] / sum) * 6 * HOUR;
    S.enterFact(ctx, timers[0], Math.round(share * 1.5));
    assert.ok(S.rems(ctx)[0] < start[0], `${weights}: остаток упал`);
    conserved(ctx, `${weights}: после перевыполнения`);
    S.enterFact(ctx, timers[0], 0);
    assertRems(S.rems(ctx), start, `${weights}: возврат к началу`);
    ctx.close();
  }
});

test("A4. факты у нескольких задач сразу (разные веса): Σ остатков = доступному времени, рекомендации нормированы", () => {
  const table = [
    { weights: [1, 1, 1, 1], facts: [10 * MIN, 0, 55 * MIN, 5 * MIN] },
    { weights: [6, 3, 1], facts: [2 * HOUR, 30 * MIN, 0] },
    { weights: [1, 9], facts: [5 * HOUR, 5 * HOUR] }, // обе перевыполнены
    { weights: [2, 2, 2, 2, 2], facts: [1, 2, 3, 4, 5] },
  ];
  for (const { weights, facts } of table) {
    const { ctx, timers } = S.build({ weights, hours: 5 });
    timers.forEach((t, i) => S.enterFact(ctx, t, facts[i]));
    const snap = S.snapshot(ctx);
    const rec = snap.reduce((a, s) => a + s.rec, 0);
    assert.ok(near(rec, 1, 1e-6), `${weights}: Σ рекомендаций ${rec}`);
    // перевыполнены все — распределять всё равно есть что (День не закончился)
    if (snap.every(s => s.remaining <= 0)) {
      assert.ok(S.R(ctx) > 0);
    } else {
      conserved(ctx, `${weights}/${facts}`);
    }
    ctx.close();
  }
});

// =====================================================================
//  B. Факт × идущий отсчёт, «Всего», «Сброс», «Обновить»
// =====================================================================

test("B1. Факт, введённый ПОКА таймер идёт, не затирается отсчётом и продолжается с нового значения", () => {
  const { ctx, timers } = S.build({ weights: [1, 1, 1], hours: 3 });
  const [a, b] = timers;
  S.track(ctx, a);
  S.wait(ctx, 10 * MIN, 5);
  S.enterFact(ctx, a, 40 * MIN);
  assert.equal(a.isTracking, true, "отсчёт не прервался");
  S.wait(ctx, 5 * MIN, 5);
  assert.ok(near(a.trackedSeconds, 45 * MIN, 6), `Факт ${a.trackedSeconds}`);
  assert.ok(S.snapshot(ctx).every(s => Number.isFinite(s.remaining)));
  conserved(ctx, "после ввода на ходу", 10);
  S.track(ctx, b); // переключение отсчёта на другой таймер
  assert.equal(a.isTracking, false);
  S.wait(ctx, 2 * MIN, 5);
  assert.ok(near(a.trackedSeconds, 45 * MIN, 6), "у остановленного Факт не растёт");
  ctx.close();
});

test("B2. «Всего вручную» не ломает сохранение времени и согласуется с Фактом", () => {
  const { ctx, timers } = S.build({ weights: [2, 1, 1], hours: 4 });
  const [a, b] = timers;
  S.enterFact(ctx, a, 30 * MIN);
  S.enterTotal(ctx, b, 3 * HOUR);
  conserved(ctx, "после «Всего»");
  assert.equal(a.trackedSeconds, 30 * MIN);
  S.enterFact(ctx, b, 10 * MIN);
  assert.equal(b.trackedSeconds, 10 * MIN);
  conserved(ctx, "после Факта поверх «Всего»");
  ctx.close();
});

test("B3. «Сброс» после ручных правок равен вводу нулевого Факта", () => {
  const prepare = () => {
    const w = S.build({ weights: [3, 2, 1], hours: 6 });
    S.enterFact(w.ctx, w.timers[0], 50 * MIN);
    S.enterFact(w.ctx, w.timers[1], 5 * HOUR);
    S.enterFact(w.ctx, w.timers[0], 25 * MIN);
    return w;
  };
  const viaReset = prepare();
  S.resetTimer(viaReset.ctx, viaReset.timers[1]);
  const viaZero = prepare();
  S.enterFact(viaZero.ctx, viaZero.timers[1], 0);
  // остатки сразу после «Сброса» совпадают с введённым нулём — без «добивки» следующим кликом
  assertRems(S.rems(viaReset.ctx), S.rems(viaZero.ctx), "Сброс ≡ Факт 0");
  conserved(viaReset.ctx, "после Сброса");
  viaReset.ctx.close();
  viaZero.ctx.close();
});

test("B4. «Сброс» запущенного таймера со старым Фактом сразу даёт верное «Осталось» (не завышенное на Факт)", () => {
  const { ctx, timers } = S.build({ weights: [1, 1, 1], hours: 3 });
  const [a] = timers;
  S.enterFact(ctx, a, 40 * MIN);
  S.track(ctx, a);
  S.resetTimer(ctx, a);
  assert.equal(a.trackedSeconds, 0);
  conserved(ctx, "сразу после Сброса идущего таймера");
  ctx.close();
});

test("B5. «Обновить» и любой клик идемпотентны: повторы не двигают остатки", () => {
  const { ctx, timers } = S.build({ weights: [2, 1, 3], hours: 5 });
  S.enterFact(ctx, timers[0], 70 * MIN);
  S.enterFact(ctx, timers[2], 4 * HOUR);
  S.wait(ctx, 15 * MIN, 30);
  S.refreshTimer(ctx, timers[1]);
  const once = S.rems(ctx);
  for (let i = 0; i < 4; i++) S.refreshTimer(ctx, timers[i % 3]);
  assertRems(S.rems(ctx), once, "после повторных «Обновить»");
  ctx.close();
});

// =====================================================================
//  C. Время: отсчёт, простой, гранулярность тиков, смена «Конца»
// =====================================================================

test("C1. гранулярность тиков не влияет на результат (ручной Факт в середине отсчёта)", () => {
  const run = step => {
    const { ctx, timers } = S.build({ weights: [2, 1, 1], hours: 3 });
    S.enterFact(ctx, timers[1], 20 * MIN);
    S.track(ctx, timers[0]);
    S.wait(ctx, 10 * MIN, step);
    S.enterFact(ctx, timers[2], 5 * MIN);
    S.wait(ctx, 10 * MIN, step);
    const result = { rems: S.rems(ctx), tracked: timers.map(t => Math.round(t.trackedSeconds)) };
    ctx.close();
    return result;
  };
  const base = run(1);
  for (const step of [7, 50, 200]) {
    const r = run(step);
    assert.deepEqual(r.tracked, base.tracked, `шаг ${step}: Факт`);
    assertRems(r.rems, base.rems, `шаг ${step}: остатки`, 2);
  }
});

test("C2. простой без отсчёта: время утекает пропорционально весам, Σ = доступному, Факт не трогается", () => {
  const { ctx, timers } = S.build({ weights: [3, 1], hours: 4 });
  S.enterFact(ctx, timers[1], 10 * MIN);
  const before = S.rems(ctx);
  S.wait(ctx, HOUR, 30);
  const after = S.rems(ctx);
  assert.deepEqual(timers.map(t => t.trackedSeconds), [0, 10 * MIN]);
  conserved(ctx, "после часа простоя");
  assert.ok(after[0] < before[0] && after[1] < before[1], "время на задачи сокращается");
  // доля задачи 0 от простоя — её вес (3 из 4 у включённых)
  const lost = [before[0] - after[0], before[1] - after[1]];
  assert.ok(near(lost[0] + lost[1], HOUR, 3), `потеряно ${lost}`);
  ctx.close();
});

test("C3. работа над одной задачей и простой в смеси: Σ остатков следует за часами", () => {
  const { ctx, timers } = S.build({ weights: [1, 1, 2], hours: 6 });
  S.track(ctx, timers[2]);
  S.wait(ctx, 25 * MIN, 25);
  S.track(ctx, timers[2]); // пауза
  S.wait(ctx, 10 * MIN, 25); // простой
  S.track(ctx, timers[0]);
  S.wait(ctx, 15 * MIN, 25);
  conserved(ctx, "после «работа–простой–работа»", 25);
  assert.ok(near(timers[2].trackedSeconds, 25 * MIN, 1) && near(timers[0].trackedSeconds, 15 * MIN, 1));
  ctx.close();
});

test("C4. смена «Конца» после правок Факта: Факт сохранён, Σ = новое доступное, веса задают соотношение", () => {
  const { ctx, timers } = S.build({ weights: [1, 3], hours: 2 });
  S.enterFact(ctx, timers[0], 5 * MIN);
  S.enterFact(ctx, timers[1], 20 * MIN);
  for (const h of [6, 1, 9]) {
    S.setEndIn(ctx, h);
    assert.deepEqual(timers.map(t => t.trackedSeconds), [5 * MIN, 20 * MIN], `Конец через ${h} ч`);
    conserved(ctx, `Конец через ${h} ч`);
    assert.ok(Math.abs(S.R(ctx) - h * HOUR) < 3);
  }
  ctx.close();
});

// =====================================================================
//  D. Структура: добавить / удалить / слить после правок
// =====================================================================

test("D1. добавление задачи после правок Факта: у новой неотрицательный остаток, чужие Факты целы", () => {
  const { ctx, timers } = S.build({ weights: [1, 1], hours: 4 });
  S.enterFact(ctx, timers[0], 30 * MIN);
  S.enterFact(ctx, timers[1], 90 * MIN);
  S.addViaUi(ctx, "Новая", 0.25);
  const all = ctx.AppState.getTimers();
  assert.equal(all.length, 3);
  const fresh = all.find(t => t.name === "Новая");
  assert.equal(fresh.trackedSeconds, 0);
  assert.ok(S.rems(ctx).every(Number.isFinite));
  assert.ok(ctx.DayAllocation.remaining(fresh) > 0, "новая задача получает время");
  assert.deepEqual([timers[0].trackedSeconds, timers[1].trackedSeconds], [30 * MIN, 90 * MIN]);
  assert.ok(near(S.sumTargetsCheck ? 1 : ctx.sumTargets(), 1, 1e-6));
  conserved(ctx, "после добавления");
  ctx.close();
});

test("D2. удаление перевыполненной задачи возвращает время остальным", () => {
  const { ctx, timers } = S.build({ weights: [1, 1, 1], hours: 3 });
  S.enterFact(ctx, timers[0], 2 * HOUR);
  const before = S.rems(ctx);
  S.deleteTimer(ctx, timers[0]);
  const after = S.rems(ctx);
  assert.equal(after.length, 2);
  conserved(ctx, "после удаления");
  assert.ok(after[0] >= before[1] - 1 && after[1] >= before[2] - 1, `${before} → ${after}`);
  ctx.close();
});

test("D3. слияние двух задач с Фактами: Факт складывается, время сохраняется", () => {
  const { ctx, timers } = S.build({ weights: [1, 1, 2], hours: 6 });
  S.enterFact(ctx, timers[0], 25 * MIN);
  S.enterFact(ctx, timers[1], 35 * MIN);
  S.enterFact(ctx, timers[2], 10 * MIN);
  ctx.MergeController.mergeIntoTimer(timers[0].id, [timers[1].id]);
  ctx.AppController.autoUpdate();
  ctx.tick();
  const left = ctx.AppState.getTimers();
  assert.equal(left.length, 2);
  const merged = left.find(t => t.id === timers[0].id);
  assert.ok(near(merged.trackedSeconds, 60 * MIN, 1), `Факт ${merged.trackedSeconds}`);
  conserved(ctx, "после слияния");
  ctx.close();
});

// =====================================================================
//  E. Снежинка и папки в смеси с Фактом
// =====================================================================

test("E1. снежинка: остальные делят доступное время по весам, Факт замороженной правится, возврат = как без заморозки", () => {
  const w = S.build({ weights: [2, 1, 1], hours: 4 });
  const { ctx, timers } = w;
  S.enterFact(ctx, timers[1], 15 * MIN);
  const noFreeze = S.rems(ctx);
  S.snow(ctx, timers[2]);
  let snap = S.snapshot(ctx);
  assert.equal(snap[2].remaining, 0);
  conserved(ctx, "при снежинке");
  S.enterFact(ctx, timers[2], 3 * HOUR); // Факт замороженной редактируется
  assert.equal(timers[2].trackedSeconds, 3 * HOUR);
  conserved(ctx, "Факт замороженной не влияет на остальных");
  S.enterFact(ctx, timers[2], 0);
  S.snow(ctx, timers[2]);
  assertRems(S.rems(ctx), noFreeze, "после возврата из заморозки");
  ctx.close();
});

test("E2. снежинка на папке замораживает всё содержимое; ручной Факт внутри не крадёт время у остальных", () => {
  const { ctx, timers } = S.build({ weights: [1, 1, 1, 1], hours: 4 });
  const folder = ctx.addFolder("Заморозить");
  ctx.moveToFolder(timers[0].id, folder.id);
  ctx.moveToFolder(timers[1].id, folder.id);
  S.snow(ctx, folder.id);
  const scope = ctx.DayAllocation.scope();
  assert.ok(scope.frozen.has(timers[0].id) && scope.frozen.has(timers[1].id), "дети заморожены");
  assert.ok(!scope.frozen.has(timers[2].id));
  const before = S.rems(ctx);
  S.enterFact(ctx, timers[0], 2 * HOUR);
  assertRems(S.rems(ctx), before, "Факт замороженного не меняет остатки");
  conserved(ctx, "при замороженной папке");
  assert.ok(near(S.rems(ctx)[2], S.R(ctx) / 2, 2), "двое оставшихся делят время поровну");
  ctx.close();
});

test("E3. заморозка идущего таймера останавливает отсчёт и не теряет Факт", () => {
  const { ctx, timers } = S.build({ weights: [1, 1], hours: 2 });
  S.track(ctx, timers[0]);
  S.wait(ctx, 12 * MIN, 6);
  S.snow(ctx, timers[0]);
  assert.equal(timers[0].isTracking, false);
  assert.ok(near(timers[0].trackedSeconds, 12 * MIN, 1));
  assert.equal(S.snapshot(ctx)[0].remaining, 0);
  conserved(ctx, "после заморозки идущего");
  ctx.close();
});

// =====================================================================
//  F. Суточный сброс: «проспанная» граница, перезагрузка
// =====================================================================

test("F1. ролловер после Фактов: факты обнулены, новый день начинается с полного времени", () => {
  const { ctx, timers } = S.build({ weights: [1, 2], hours: 1 });
  S.enterFact(ctx, timers[0], 7 * MIN);
  S.enterFact(ctx, timers[1], 50 * MIN);
  S.rollover(ctx);
  assert.deepEqual(timers.map(t => t.trackedSeconds), [0, 0]);
  conserved(ctx, "новый день");
  assert.ok(S.R(ctx) > 20 * HOUR, "новое «Конец» — завтра");
  ctx.close();
});

test("F2. проспанная граница: часы ушли на 6 ч за «Конец», на новом дне не списана ночь", () => {
  const { ctx, timers } = S.build({ weights: [1, 1, 1], hours: 2 });
  S.enterFact(ctx, timers[0], 30 * MIN);
  ctx.tick(); // взвод away
  const end = ctx.AppState.getGlobalEndTime().getTime();
  ctx.clock.at(end + 6 * HOUR * 1000); // вкладка спала: тиков не было
  ctx.tick();
  // доступно ~18 ч нового дня; без переноса точки простоя из них вычиталась бы ещё и вся ночь
  conserved(ctx, "новый день после проспанной границы");
  assert.ok(S.R(ctx) > 17 * HOUR, `доступно `);
  const fresh = S.rems(ctx);
  fresh.forEach(v => assert.ok(v > 0, "у каждой задачи нового дня есть время"));
  ctx.close();
});

test("F2b. проспанная граница при ИДУЩЕМ таймере: время идёт новому дню, но не больше, чем с границы", () => {
  const { ctx, timers } = S.build({ weights: [1, 1], hours: 2 });
  S.track(ctx, timers[0]);
  S.wait(ctx, 10 * MIN, 10);
  const end = ctx.AppState.getGlobalEndTime().getTime();
  ctx.clock.at(end + 3 * HOUR * 1000);
  ctx.tick();
  assert.ok(timers[0].trackedSeconds <= 3 * HOUR + 2, `Факт нового дня ${timers[0].trackedSeconds}`);
  assert.ok(S.snapshot(ctx).every(s => Number.isFinite(s.remaining)));
  conserved(ctx, "идущий таймер, проспанная граница", 5);
  ctx.close();
});

test("F3. перезагрузка в середине дня сохраняет Факты и остатки (после ручных правок и паузы)", () => {
  const { ctx, timers } = S.build({ weights: [2, 1, 1], hours: 6 });
  S.enterFact(ctx, timers[0], 40 * MIN);
  S.track(ctx, timers[1]);
  S.wait(ctx, 8 * MIN, 8);
  S.track(ctx, timers[1]);
  S.enterFact(ctx, timers[2], 3 * HOUR);
  const before = S.snapshot(ctx).map(s => [Math.round(s.tracked), Math.round(s.remaining)]);
  const next = S.reload(ctx);
  next.tick();
  const after = S.snapshot(next).map(s => [Math.round(s.tracked), Math.round(s.remaining)]);
  after.forEach((row, i) => {
    assert.equal(row[0], before[i][0], `Факт #${i}`);
    assert.ok(near(row[1], before[i][1], 3), `остаток #${i}: ${before[i][1]} → ${row[1]}`);
  });
  next.close();
});

test("F4. сцепка: перезагрузка → ролловер → Факт → Сброс не ломает сохранение времени", () => {
  let w = S.build({ weights: [1, 1, 2], hours: 2 });
  S.enterFact(w.ctx, w.timers[2], 25 * MIN);
  w.ctx = S.reload(w.ctx);
  S.rollover(w.ctx);
  const timers = Array.from(w.ctx.AppState.getTimers());
  S.enterFact(w.ctx, timers[0], 90 * MIN);
  S.resetTimer(w.ctx, timers[0]);
  S.wait(w.ctx, 5 * MIN, 25);
  conserved(w.ctx, "цепочка", 25);
  w.ctx.close();
});

// =====================================================================
//  G. Цели, рекомендации, вырожденные случаи
// =====================================================================

test("G1. правка целей после Фактов: Σ целей = 1, Σ рекомендаций = 1, время сохраняется", () => {
  const { ctx, timers } = S.build({ weights: [1, 1, 1, 1], hours: 5 });
  S.enterFact(ctx, timers[0], 80 * MIN);
  S.enterFact(ctx, timers[3], 10 * MIN);
  for (const [i, v] of [[1, 0.5], [2, 0.1], [0, 0.4]]) {
    S.editTarget(ctx, timers[i], v);
    assert.ok(near(ctx.sumTargets(), 1, 1e-6), `Σ целей после ${i}=${v}`);
    assert.ok(near(S.snapshot(ctx).reduce((a, s) => a + s.rec, 0), 1, 1e-6));
    conserved(ctx, `после цели ${i}=${v}`);
  }
  ctx.close();
});

test("G2. правка цели при снежинке не оставляет расхождения планов и остатков", () => {
  const { ctx, timers } = S.build({ weights: [1, 1, 1], hours: 4 });
  S.enterFact(ctx, timers[0], 20 * MIN);
  S.snow(ctx, timers[2]);
  S.editTarget(ctx, timers[0], 0.6);
  conserved(ctx, "сразу после правки цели при заморозке");
  ctx.close();
});

test("G3. у всех задач перевыполнение: рекомендации остаются нормированными, числа конечны", () => {
  const { ctx, timers } = S.build({ weights: [1, 1, 5], hours: 2 });
  timers.forEach(t => S.enterFact(ctx, t, 6 * HOUR));
  const snap = S.snapshot(ctx);
  snap.forEach(s => ["tracked", "planned", "remaining", "rec"].forEach(k => assert.ok(Number.isFinite(s[k]), `${s.name}.${k}`)));
  assert.ok(near(snap.reduce((a, s) => a + s.rec, 0), 1, 1e-6), "Σ рекомендаций");
  // и возврат: сбросить факты — всё снова положительно
  timers.forEach(t => S.enterFact(ctx, t, 0));
  S.rems(ctx).forEach(v => assert.ok(v > 0));
  conserved(ctx, "после возврата");
  ctx.close();
});

test("G4. «Конец» через минуту: остатки неотрицательно ограничены доступным временем и не NaN", () => {
  const { ctx, timers } = S.build({ weights: [1, 2], hours: 3 });
  S.enterFact(ctx, timers[0], 2 * HOUR);
  ctx.setEndTime(hhmm(ctx.clock.now - S.T0 + 60_000));
  ctx.AppController.autoUpdate();
  ctx.tick();
  const r = S.R(ctx);
  assert.ok(r > 0 && r <= 61);
  S.snapshot(ctx).forEach(s => assert.ok(Number.isFinite(s.remaining)));
  assert.ok(S.sumPositive(ctx) <= r + 2);
  ctx.close();
});
