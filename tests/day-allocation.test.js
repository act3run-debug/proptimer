"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { setup, hhmm } = require("./harness.js");
const withCtx = (name, run) => test(name, t => {
  const ctx = setup();
  t.after(() => ctx.close());
  run(ctx);
});

function scene(ctx) {
  const timers = Array.from("ABCD", name => ctx.addTimer({
    name, proportion: 0.25, targetProportion: 0.25,
  }));
  ctx.setEndTime(hhmm(3 * 3600000));
  ctx.AppController.calculateRecommendations();
  return timers;
}
const snow = (ctx, node) => ctx.document.getElementById(`day-freeze-${node.id}`);
const toggle = (ctx, node) => ctx.click(snow(ctx, node));
const track = (ctx, timer) => ctx.card(timer).querySelector('button[data-action="track"]');
const remaining = timers => timers.map(t => t.remainingSeconds);
const proportions = timers => timers.map(t => [t.targetProportion, t.recommendedProportion, t.proportion]);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`);

withCtx("снежинка: из четырёх равных таймеров три получают ровно по часу, без изменения целей и рекомендаций", ctx => {
  const timers = scene(ctx);
  const [a, b] = timers;
  const before = proportions(timers);
  const recLabel = ctx.cardText(b, "recommendation");
  assert.deepEqual(remaining(timers), [2700, 2700, 2700, 2700]);
  assert.equal(snow(ctx, a).getAttribute("aria-pressed"), "false");
  assert.ok(ctx.isVisible(snow(ctx, a)), "видна и в компактной карточке");
  toggle(ctx, a);
  assert.equal(snow(ctx, a).getAttribute("aria-pressed"), "true");
  assert.deepEqual(remaining(timers), [0, 3600, 3600, 3600]);
  assert.equal(ctx.cardText(b, "remaining"), "01:00:00");
  assert.equal(ctx.cardText(b, "planned"), "01:00:00");
  assert.equal(ctx.cardText(b, "recommendation"), recLabel);
  assert.equal(ctx.cardText(a, "priority"), "Заморожено");
  assert.deepEqual(proportions(timers), before);
  ctx.AppController.refreshDistribution();
  assert.deepEqual(proportions(timers), before);
  assert.deepEqual(remaining(timers), [0, 3600, 3600, 3600]);
  toggle(ctx, a);
  assert.deepEqual(remaining(timers), [2700, 2700, 2700, 2700]);
  assert.deepEqual(proportions(timers), before);
  assert.equal(ctx.cardText(a, "priority"), "Приоритет: 1");
});

withCtx("перераспределение сохраняет соотношение неравных весов и отдельно заданные рекомендации", ctx => {
  const timers = scene(ctx);
  [0.4, 0.3, 0.2, 0.1].forEach((weight, i) => { timers[i].proportion = weight; });
  timers[1].recommendedProportion = 0.171;
  const before = proportions(timers);
  toggle(ctx, timers[0]);
  [0, 5400, 3600, 1800].forEach((value, i) => near(timers[i].remainingSeconds, value));
  assert.deepEqual(proportions(timers), before);
});

withCtx("снежинка группы действует на всю ветку, но сохраняет собственную заморозку потомков", ctx => {
  const [a, b, c, d] = scene(ctx);
  const parent = ctx.addFolder("Группа");
  const child = ctx.addFolder("Подгруппа", parent);
  ctx.moveToFolder(a.id, parent.id);
  ctx.moveToFolder(b.id, child.id);
  const renderTarget = () => ctx.document.getElementById(`folder-target-${parent.id}`).textContent;
  const target = renderTarget();
  toggle(ctx, child);
  toggle(ctx, parent);
  assert.equal(renderTarget(), target);
  assert.deepEqual(remaining([a, b, c, d]), [0, 0, 5400, 5400]);
  assert.equal(snow(ctx, child).disabled, true);
  assert.equal(snow(ctx, b).getAttribute("aria-pressed"), "true");
  toggle(ctx, child); // даже искусственный клик не меняет флаг подгруппы
  toggle(ctx, parent);
  assert.deepEqual(remaining([a, b, c, d]), [3600, 0, 3600, 3600]);
  assert.equal(snow(ctx, child).disabled, false);
  toggle(ctx, child);
  assert.deepEqual(remaining([a, b, c, d]), [2700, 2700, 2700, 2700]);
});

withCtx("заморозка работающей задачи ставит её на паузу, сохраняя Факт; оттаивание не запускает отсчёт", ctx => {
  const [a, b] = scene(ctx);
  ctx.click(track(ctx, a));
  ctx.clock.advanceSec(120);
  toggle(ctx, a);
  assert.equal(a.isTracking, false);
  assert.equal(a.trackedSeconds, 120);
  assert.equal(a.remainingSeconds, 0);
  assert.equal(track(ctx, a).disabled, true);
  ctx.click(track(ctx, a));
  assert.equal(a.isTracking, false);
  near(b.remainingSeconds, 3560);
  toggle(ctx, a);
  assert.equal(track(ctx, a).disabled, false);
  assert.equal(a.isTracking, false);
  assert.equal(a.trackedSeconds, 120);
});

withCtx("перенос в замороженную папку исключает таймер и останавливает отсчёт; перенос обратно возвращает время", ctx => {
  const [a] = scene(ctx);
  const group = ctx.addFolder("Группа");
  toggle(ctx, group);
  ctx.click(track(ctx, a));
  ctx.clock.advanceSec(10);
  assert.equal(ctx.moveToFolder(a.id, group.id), true);
  assert.equal(a.isTracking, false);
  assert.equal(a.trackedSeconds, 10);
  assert.equal(track(ctx, a).disabled, true);
  assert.equal(a.remainingSeconds, 0);
  assert.equal(ctx.moveToFolder(a.id, null), true);
  assert.equal(track(ctx, a).disabled, false);
  assert.ok(a.remainingSeconds > 0);
});

withCtx("в простое уменьшается только доступное время активных задач; все замороженные дают нули", ctx => {
  const timers = scene(ctx);
  const [a, b] = timers;
  toggle(ctx, a);
  ctx.tick();
  ctx.clock.advanceSec(30);
  ctx.tick();
  assert.equal(a.remainingSeconds, 0);
  near(b.remainingSeconds, 3590);
  timers.slice(1).forEach(t => toggle(ctx, t));
  assert.deepEqual(remaining(timers), [0, 0, 0, 0]);
  toggle(ctx, b);
  assert.equal(b.remainingSeconds, 10770);
});

withCtx("если остались только таймеры нулевого веса, планы не становятся NaN", ctx => {
  const [a, b, c, d] = scene(ctx);
  b.proportion = c.proportion = d.proportion = 0;
  toggle(ctx, a);
  assert.deepEqual(remaining([a, b, c, d]), [0, 0, 0, 0]);
});

withCtx("граница сессии не снимает снежинку: в новом дне распределение снова идёт без замороженного", ctx => {
  const [a, b] = scene(ctx);
  const before = ctx.AppState.getGlobalEndTime().getTime();
  toggle(ctx, a);
  ctx.clock.advanceSec(3 * 3600);
  ctx.tick();
  assert.ok(ctx.AppState.getGlobalEndTime().getTime() > before);
  assert.equal(snow(ctx, a).getAttribute("aria-pressed"), "true");
  assert.equal(a.remainingSeconds, 0);
  assert.ok(b.remainingSeconds > 0);
});

withCtx("Конструктор не видит снежинок: те же интервалы, цели и флаги после сохранения", ctx => {
  const [a, b] = scene(ctx);
  const group = ctx.addFolder("Группа");
  ctx.moveToFolder(a.id, group.id);
  const draft = () => ctx.DayDraft.fromMain();
  const snapshot = () => JSON.stringify(draft().all().map(n => [n.name, n.parent, n.s, n.e]));
  const before = snapshot();
  toggle(ctx, group);
  toggle(ctx, b);
  assert.equal(snapshot(), before);
  assert.equal(draft().commit().ok, true);
  assert.equal(snapshot(), before);
  assert.equal(snow(ctx, group).getAttribute("aria-pressed"), "true");
  assert.equal(snow(ctx, b).getAttribute("aria-pressed"), "true");
});

withCtx("сохранение и облачный снимок содержат собственные флаги группы и таймера", ctx => {
  const [a, b] = scene(ctx);
  const group = ctx.addFolder("Группа");
  ctx.moveToFolder(b.id, group.id);
  ctx.StorageService.saveToLocalStorage();
  const store = ctx.window.localStorage;
  const before = ctx.CloudSync.meaningfulProjection({ tree: store.getItem("tree") });
  toggle(ctx, b);
  toggle(ctx, group);
  const raw = store.getItem("tree");
  assert.notEqual(ctx.CloudSync.meaningfulProjection({ tree: raw }), before);
  assert.equal(ctx.StorageService.loadFromLocalStorage(), true);
  ctx.TimerView.renderTree();
  assert.equal(snow(ctx, group).getAttribute("aria-pressed"), "true");
  assert.equal(snow(ctx, b).disabled, true);
  toggle(ctx, group);
  assert.equal(snow(ctx, b).getAttribute("aria-pressed"), "true");
  assert.equal(snow(ctx, a).getAttribute("aria-pressed"), "false");
});

withCtx("снежинка не применяет черновик режима «Заморозить для редактирования»", ctx => {
  const [a, b] = scene(ctx);
  ctx.click(ctx.document.getElementById("freezeButton"));
  const input = ctx.elementOf(b, "target");
  input.value = "0.5";
  ctx.change(input);
  toggle(ctx, a);
  assert.equal(ctx.FreezeMode.active, true);
  assert.equal(input.value, "0.5");
  assert.equal(b.targetProportion, 0.25);
  assert.equal(b.remainingSeconds, 3600);
});
