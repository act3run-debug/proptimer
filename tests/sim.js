// Общий «симулятор пользователя» для комбинаторных и случайных тестов.
//
// Всё, что умеет человек, выполняется настоящими кликами и вводом в поля
// (а не вызовами моделей), чтобы тесты проходили тем же путём, что и экран:
// «Факт» и «Всего» вручную, старт/пауза, «Сброс», «Удалить», «Обновить»,
// снежинка, правка «Целевой пропорции», «Конец», папки, суточный сброс,
// перезагрузка страницы, течение времени.
//
// Модуль не содержит тестов — его подключают файлы `*.test.js`.
"use strict";

const { setup, DEFAULT_END, T0, hhmm } = require("./harness.js");

const MIN = 60;
const HOUR = 3600;

/** mulberry32 — маленький детерминированный генератор. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Сцена: n задач с весами/целями из `weights` (нормируются), «Конец» через
 * `hours` часов от T0. Часы выровнены, рекомендации посчитаны.
 */
function build({ weights = [1, 1], hours = 2, now, end, names } = {}) {
  const ctx = setup(now === undefined ? {} : { now });
  const sum = weights.reduce((s, w) => s + w, 0);
  const timers = weights.map((w, i) =>
    ctx.addTimer({
      name: names ? names[i] : "T" + i,
      proportion: w / sum,
      targetProportion: w / sum,
    })
  );
  ctx.setEndTime(end || hhmm(hours * 3_600_000));
  ctx.recomputePlans();
  ctx.AppState.setLastUpdateTime(new Date(ctx.clock.now));
  ctx.AppController.calculateRecommendations();
  return { ctx, timers };
}

// ---------------------------------------------------------------------
//  Действия пользователя
// ---------------------------------------------------------------------
const btn = (ctx, timer, action) =>
  ctx.card(timer).querySelector(`button[data-action="${action}"]`);

function hms(seconds) {
  return [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60];
}

/** Поля «Факт вручную» + «Применить». */
function enterFact(ctx, timer, seconds) {
  const card = ctx.card(timer);
  const [h, m, s] = hms(Math.round(seconds));
  card.querySelector('input[data-type="tracked-hours"]').value = h;
  card.querySelector('input[data-type="tracked-minutes"]').value = m;
  card.querySelector('input[data-type="tracked-seconds"]').value = s;
  ctx.click(btn(ctx, timer, "apply-tracked"));
}

/** Поля «Всего вручную» + «Применить». */
function enterTotal(ctx, timer, seconds) {
  const card = ctx.card(timer);
  const [h, m, s] = hms(Math.round(seconds));
  card.querySelector('input[data-type="total-hours"]').value = h;
  card.querySelector('input[data-type="total-minutes"]').value = m;
  card.querySelector('input[data-type="total-seconds"]').value = s;
  ctx.click(btn(ctx, timer, "apply-total"));
}

/** «+ Добавить таймер»: окно, имя, доля, «Создать». */
function addViaUi(ctx, name, share) {
  ctx.click(ctx.document.querySelector('#globalControls button[data-action="add-timer"]'));
  ctx.document.getElementById("addTaskName").value = name;
  ctx.document.getElementById("addTaskProportion").value = String(share);
  ctx.click(ctx.document.getElementById("addTaskConfirm"));
}

const track = (ctx, timer) => ctx.click(btn(ctx, timer, "track"));
const resetTimer = (ctx, timer) => ctx.click(btn(ctx, timer, "reset"));
const deleteTimer = (ctx, timer) => ctx.click(btn(ctx, timer, "delete"));
const refreshTimer = (ctx, timer) => ctx.click(btn(ctx, timer, "update"));

/** Снежинка (исключить из распределения / вернуть). */
function snow(ctx, nodeOrId) {
  const id = typeof nodeOrId === "object" ? nodeOrId.id : nodeOrId;
  ctx.click(ctx.document.getElementById(`day-freeze-${id}`));
}

/** Правка поля «Целевая пропорция» (глобальная). */
function editTarget(ctx, timer, value) {
  const input = ctx.card(timer).querySelector('input[data-action="target-proportion"]');
  input.value = String(value);
  ctx.change(input);
}

/** Течение времени: секунды настенных часов и одно «сердцебиение» на шаг. */
function wait(ctx, seconds, step = 5) {
  // реальное приложение «бьётся» каждые 200 мс: перед паузой был тик
  ctx.tick();
  let left = seconds;
  while (left > 0) {
    const d = Math.min(step, left);
    ctx.clock.advanceSec(d);
    ctx.tick();
    left -= d;
  }
}

/** «Конец» дня через `hours` часов ОТ ТЕКУЩЕГО момента. */
function setEndIn(ctx, hours) {
  ctx.setEndTime(hhmm(ctx.clock.now - T0 + Math.round(hours * 3_600_000)));
  ctx.AppState.setLastUpdateTime(new Date(ctx.clock.now));
  ctx.AppController.calculateRecommendations();
}

/** Наступил «Конец»: часы идут за границу сессии, затем обычное «сердцебиение». */
function rollover(ctx) {
  const end = ctx.AppState.getGlobalEndTime();
  ctx.clock.at(Math.max(ctx.clock.now, end.getTime()) + 1000);
  ctx.tick();
}

/** «Перезагрузка страницы»: сохранить, поднять новый документ с тем же localStorage. */
function reload(ctx) {
  ctx.StorageService.saveToLocalStorage();
  const heartbeat = Number(ctx.window.localStorage.getItem("lastSaveAt")) || ctx.clock.now;
  const next = setup({ now: Math.max(heartbeat, ctx.clock.now) });
  const ls = ctx.window.localStorage;
  for (let i = 0; i < ls.length; i++) {
    next.window.localStorage.setItem(ls.key(i), ls.getItem(ls.key(i)));
  }
  ctx.close();
  next.StorageService.loadTimersFromLocalStorage();
  next.AppState.setLastUpdateTime(new Date(next.clock.now));
  return next;
}

// ---------------------------------------------------------------------
//  Наблюдение
// ---------------------------------------------------------------------
const R = ctx => ctx.TimeCalculator.getTotalTime();

/** Состояние всех таймеров «как видит модель» (после тика). */
function snapshot(ctx) {
  const scope = ctx.DayAllocation.scope();
  return Array.from(ctx.AppState.getTimers()).map(t => ({
    id: t.id,
    name: t.name,
    tracked: t.trackedSeconds,
    planned: t.plannedSeconds,
    remaining: ctx.DayAllocation.remaining(t, scope),
    rec: t.recommendedProportion,
    base: t.originalDailyTotalSeconds,
    daily: t.dailyTotalSeconds,
    frozen: scope.frozen.has(t.id),
    tracking: t.isTracking,
  }));
}

/** Остатки по порядку таймеров, округлённые до секунды. */
const rems = ctx => snapshot(ctx).map(s => Math.round(s.remaining));

/** Σ положительных остатков включённых в распределение таймеров. */
const sumPositive = ctx =>
  snapshot(ctx)
    .filter(s => !s.frozen)
    .reduce((acc, s) => acc + Math.max(0, s.remaining), 0);

module.exports = {
  MIN,
  HOUR,
  T0,
  DEFAULT_END,
  hhmm,
  rng,
  build,
  enterFact,
  enterTotal,
  addViaUi,
  track,
  resetTimer,
  deleteTimer,
  refreshTimer,
  snow,
  editTarget,
  wait,
  setEndIn,
  rollover,
  reload,
  R,
  snapshot,
  rems,
  sumPositive,
};
