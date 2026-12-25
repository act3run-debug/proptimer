// Регрессии трёх багов, найденных пользователем.
//
// 1. Ручная правка «Факта» не влияла на пересчёт «Осталось»: при увеличении
//    Факта остаток других задач уменьшался, а при уменьшении — не возвращался.
//    Причины: ручное уменьшение Факта не уменьшало накопленную базу
//    (originalDailyTotalSeconds), а флаг «перевыполнена» считался по плану
//    прошлого пересчёта (Факт > План) и «залипал» у задачи с нулевым весом.
//    Старые тесты проверяли только «Сброс» и совпадение экрана с полным
//    пересчётом — а это тавтология: оба пути вели к одинаковой ошибке.
// 2. День не закончился, а на всех таймерах «не хватает времени»: «Осталось»
//    считалось как План − Факт, где План — доля ещё не прошедшего времени, а
//    Факт — всё, что набрано с начала сессии (прошедшее время вычиталось
//    дважды), а если перевыполнены все задачи — все рекомендации = 0.
// 3. iOS Safari: приложение открывалось, но клики не работали. Notification
//    API в Safari вне «домашнего экрана» отсутствует, и обращение к нему на
//    верхнем уровне скрипта бросало ReferenceError — остальной код
//    (AppState, контроллеры) не выполнялся. Стенд всегда подставлял
//    Notification, поэтому тесты этого не ловили.
//
// Запуск:  npm test     (node --test)
"use strict";

const test = require("node:test");
const { after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { setup, closeAll, hhmm, INDEX_PATH } = require("./harness.js");

after(closeAll);

const MIN = 60;
const HOUR = 3600;

/** n равных таймеров (цель и вес 1/n), «Конец» через hours часов. */
function scene(n, hours, opts = {}) {
  const ctx = setup(opts);
  const timers = Array.from({ length: n }, (_, i) =>
    ctx.addTimer({ name: "T" + i, proportion: 1 / n, targetProportion: 1 / n })
  );
  ctx.setEndTime(hhmm(hours * 3_600_000));
  ctx.recomputePlans();
  ctx.AppState.setLastUpdateTime(new Date(ctx.clock.now));
  ctx.AppController.calculateRecommendations();
  return { ctx, timers };
}

const click = (ctx, t, action) =>
  ctx.click(ctx.card(t).querySelector(`button[data-action="${action}"]`));

/** Ввод «Факта» вручную через настоящие поля и кнопку «Применить». */
function enterFact(ctx, timer, seconds) {
  const card = ctx.card(timer);
  card.querySelector('input[data-type="tracked-hours"]').value = Math.floor(seconds / 3600);
  card.querySelector('input[data-type="tracked-minutes"]').value = Math.floor((seconds % 3600) / 60);
  card.querySelector('input[data-type="tracked-seconds"]').value = seconds % 60;
  click(ctx, timer, "apply-tracked");
}

const rem = (ctx, t) => ctx.AppState.findTimerById(t.id).remainingSeconds;
const remAll = (ctx, timers) => timers.map(t => Math.round(rem(ctx, t)));
const sumPositive = (ctx, timers) =>
  timers.reduce((s, t) => s + Math.max(0, rem(ctx, t)), 0);
const near = (a, b, eps = 1.5) => Math.abs(a - b) <= eps;

// =====================================================================
//  Баг 1. Ручная правка «Факта» пересчитывает «Осталось» в обе стороны
// =====================================================================

test("баг 1: Факт вверх → остаток падает, Факт вниз → остаток возвращается", () => {
  const { ctx, timers } = scene(4, 3);
  const [a, b, c, d] = timers;
  assert.deepEqual(remAll(ctx, timers), [2700, 2700, 2700, 2700], "старт: 3 ч / 4 задачи");

  enterFact(ctx, a, 30 * MIN);
  // Факт введён вручную — настенное время не шло: доступно по-прежнему 3 ч,
  // из них A нужно ещё 15 мин из 150 «необходимых» → 18 мин
  assert.ok(near(rem(ctx, a), 18 * MIN), `A: осталось ${rem(ctx, a)}`);
  const afterUp = remAll(ctx, timers);
  assert.ok(afterUp[1] >= 2700 - 1, "после ввода Факта у остальных остаток не меньше 45 мин");
  assert.ok(near(sumPositive(ctx, timers), 3 * HOUR), "Σ остатков = реально доступное время");

  enterFact(ctx, a, 60 * MIN);
  const at60 = remAll(ctx, timers);
  assert.ok(near(sumPositive(ctx, timers), 3 * HOUR));
  assert.ok(at60[0] < 0, "A перевыполнена (60 мин при цели 45)");

  // Главное: уменьшение Факта возвращает время
  enterFact(ctx, a, 10 * MIN);
  const at10 = remAll(ctx, timers);
  assert.ok(at10[0] > at60[0], `A: ${at10[0]} > ${at60[0]}`);
  assert.ok(at10[0] > 0, "A снова имеет доступное время");
  assert.ok(near(sumPositive(ctx, timers), 3 * HOUR));

  enterFact(ctx, a, 0);
  assert.deepEqual(remAll(ctx, timers), [2700, 2700, 2700, 2700], "Факт = 0 → как в начале");
  assert.ok(d && c && b);
  ctx.close();
});

test("баг 1: путь не важен — вверх и обратно вниз даёт исходное распределение", () => {
  for (const [from, to] of [[0, 90 * MIN], [20 * MIN, 5 * MIN], [45 * MIN, 44 * MIN]]) {
    const { ctx, timers } = scene(3, 3);
    const [a] = timers;
    enterFact(ctx, a, to);
    const direct = remAll(ctx, timers);
    enterFact(ctx, a, 120 * MIN); // «залипание» не должно оставлять след
    enterFact(ctx, a, from);
    enterFact(ctx, a, to);
    assert.deepEqual(remAll(ctx, timers), direct, `${from} → ${to}`);
    ctx.close();
  }
});

test("баг 1: ручное уменьшение Факта уменьшает и накопленную базу", () => {
  const { ctx, timers } = scene(2, 2);
  const [a] = timers;
  enterFact(ctx, a, 40 * MIN);
  assert.equal(a.originalDailyTotalSeconds, 40 * MIN);
  enterFact(ctx, a, 15 * MIN);
  assert.equal(a.trackedSeconds, 15 * MIN);
  assert.equal(a.dailyTotalSeconds, 15 * MIN);
  assert.equal(a.originalDailyTotalSeconds, 15 * MIN, "база следует за Фактом вниз");
  ctx.close();
});

test("баг 1: вчерашняя база выше дневного итога при уменьшении Факта не трогается", () => {
  const { ctx, timers } = scene(2, 2);
  const [a] = timers;
  a.originalDailyTotalSeconds = 5 * HOUR; // вчерашний итог
  a.dailyTotalSeconds = 0;
  enterFact(ctx, a, 30 * MIN);
  enterFact(ctx, a, 10 * MIN);
  assert.equal(a.originalDailyTotalSeconds, 5 * HOUR);
  ctx.close();
});

test("баг 1: правка Факта во время отсчёта вниз тоже возвращает время", () => {
  const { ctx, timers } = scene(4, 3);
  const [a, b] = timers;
  enterFact(ctx, a, 30 * MIN);
  enterFact(ctx, a, 60 * MIN);
  click(ctx, a, "track");
  ctx.tick();
  ctx.clock.advanceSec(60);
  ctx.tick();
  enterFact(ctx, a, 10 * MIN); // во время отсчёта
  ctx.tick();
  assert.ok(a.trackedSeconds >= 10 * MIN && a.trackedSeconds < 10 * MIN + 5);
  assert.ok(
    a.originalDailyTotalSeconds < 20 * MIN,
    `база снизилась: ${a.originalDailyTotalSeconds}`
  );
  click(ctx, a, "track"); // пауза
  assert.ok(rem(ctx, a) > 0, `A: ${rem(ctx, a)}`);
  assert.ok(rem(ctx, b) < 3 * HOUR);
  ctx.close();
});

// =====================================================================
//  Баг 2. Доступное время всегда распределено
// =====================================================================

test("баг 2: последовательный отсчёт 4×50 мин при «Конце» через 4 ч", () => {
  const { ctx, timers } = scene(4, 4);
  for (let round = 0; round < 1; round++) {
    for (const t of timers) {
      click(ctx, t, "track");
      ctx.tick();
      ctx.clock.advanceSec(50 * MIN);
      ctx.tick();
      click(ctx, t, "track"); // пауза
      const R = ctx.TimeCalculator.getTotalTime();
      const rems = remAll(ctx, timers);
      assert.ok(R > 0);
      assert.ok(
        near(sumPositive(ctx, timers), R, 2),
        `после ${t.name}: R=${R} остатки=${rems}`
      );
      assert.ok(rems.some(x => x > 0), `не у всех «не хватает времени»: ${rems}`);
    }
  }
  // последние 40 минут поделены между всеми
  const R = ctx.TimeCalculator.getTotalTime();
  assert.ok(near(R, 40 * MIN, 2));
  for (const t of timers) assert.ok(near(rem(ctx, t), 10 * MIN, 2), `${t.name}: ${rem(ctx, t)}`);
  ctx.close();
});

test("баг 2: одна задача 30 мин из 3 ч — после паузы Σ остатков = доступному", () => {
  const { ctx, timers } = scene(4, 3);
  const [a] = timers;
  click(ctx, a, "track");
  ctx.tick();
  ctx.clock.advanceSec(30 * MIN);
  ctx.tick();
  // идущий таймер: идеальное распределение 15/45/45/45
  assert.ok(near(rem(ctx, a), 15 * MIN, 2));
  click(ctx, a, "track"); // пауза: пересчёт не должен вычесть 30 минут второй раз
  const R = ctx.TimeCalculator.getTotalTime();
  assert.ok(near(R, 150 * MIN, 2));
  assert.ok(near(sumPositive(ctx, timers), R, 2), `остатки ${remAll(ctx, timers)}`);
  ctx.close();
});

test("баг 2: перевыполнены все — доступное время всё равно делится", () => {
  // цели 0.2×4 (сумма 0.8) и у всех большая база: раньше все рекомендации = 0
  const ctx = setup();
  const timers = Array.from({ length: 4 }, (_, i) =>
    ctx.addTimer({
      name: "T" + i,
      proportion: 0.25,
      targetProportion: 0.2,
      dailyTotalSeconds: 50 * MIN,
      originalDailyTotalSeconds: 50 * MIN,
      trackedSeconds: 50 * MIN,
    })
  );
  ctx.setEndTime(hhmm(3_600_000));
  ctx.AppState.setLastUpdateTime(new Date(ctx.clock.now));
  ctx.AppController.refreshDistribution();
  const sumRec = timers.reduce((s, t) => s + t.recommendedProportion, 0);
  assert.ok(sumRec > 0.999 && sumRec < 1.001, `Σ рекомендаций ${sumRec}`);
  const R = ctx.TimeCalculator.getTotalTime();
  assert.ok(sumPositive(ctx, timers) > 0.99 * R, `остатки ${remAll(ctx, timers)} при R=${R}`);
  ctx.close();
});

test("баг 2: инвариант на случайных сценариях — Σ положительных остатков = R", () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let run = 0; run < 12; run++) {
    const n = 2 + Math.floor(rnd() * 4);
    const hours = 3 + Math.floor(rnd() * 5);
    const { ctx, timers } = scene(n, hours);
    for (let step = 0; step < 8; step++) {
      const t = timers[Math.floor(rnd() * n)];
      if (rnd() < 0.5) {
        click(ctx, t, "track");
        ctx.tick();
        ctx.clock.advanceSec(Math.floor(rnd() * 25 + 1) * MIN);
        ctx.tick();
        click(ctx, t, "track");
      } else {
        enterFact(ctx, t, Math.floor(rnd() * 90) * MIN);
      }
      const R = ctx.TimeCalculator.getTotalTime();
      if (R < 60) break;
      assert.ok(
        near(sumPositive(ctx, timers), R, 3),
        `run ${run} step ${step}: R=${R} остатки=${remAll(ctx, timers)}`
      );
    }
    ctx.close();
  }
});

test("баг 2: без Факта поведение прежнее — «Осталось» = доля доступного времени", () => {
  const { ctx, timers } = scene(3, 6);
  assert.deepEqual(remAll(ctx, timers), [7200, 7200, 7200]);
  ctx.clock.advanceSec(30 * MIN);
  ctx.tick();
  click(ctx, timers[0], "track"); // клик пересчитывает распределение
  click(ctx, timers[0], "track");
  assert.ok(near(sumPositive(ctx, timers), 5.5 * HOUR, 2));
  ctx.close();
});

// =====================================================================
//  Баг 3. Мобильный Safari
// =====================================================================

test("баг 3: без Notification API приложение инициализируется и клики работают", () => {
  const ctx = setup({ noNotification: true });
  assert.equal(typeof ctx.window.Notification, "undefined");
  const t = ctx.addTimer({ name: "A", proportion: 1, targetProportion: 1 });
  ctx.setEndTime(hhmm(2 * 3_600_000));
  ctx.recomputePlans();
  ctx.AppState.setLastUpdateTime(new Date(ctx.clock.now));
  click(ctx, t, "track");
  assert.equal(t.isTracking, true, "клик по «Старт» работает");
  ctx.clock.advanceSec(120);
  ctx.tick();
  assert.ok(near(t.trackedSeconds, 120, 1));
  click(ctx, t, "track");
  assert.equal(t.isTracking, false);
  ctx.close();
});

test("баг 3: уведомления без Notification API — не ошибка", () => {
  const ctx = setup({ noNotification: true });
  const S = ctx.NotificationService;
  assert.doesNotThrow(() => S.initializeNotificationSystem());
  assert.equal(S.checkNotificationPermission(), false);
  assert.doesNotThrow(() => S.notifyTaskCompleted("A"));
  ctx.close();
});

test("баг 3: уведомления с Notification API по-прежнему работают", () => {
  const ctx = setup();
  ctx.NotificationService.notifyTaskCompleted("A");
  assert.equal(ctx.notifications.length, 1);
  ctx.close();
});

test("баг 3: есть viewport для мобильных и нет безусловных обращений к Notification", () => {
  const html = fs.readFileSync(INDEX_PATH, "utf8");
  assert.match(html, /<meta\s+name="viewport"\s+content="width=device-width/);
  // каждое обращение к Notification — только внутри NotificationService
  // под проверкой наличия API
  const outside = html
    .split("class NotificationService")[0]
    .concat(html.split("class EventService")[1] || "")
    .match(/\bNotification\b(?!Service)/g);
  assert.equal(outside, null, "Notification вне NotificationService");
  assert.match(html, /typeof Notification === "function"/);
});
