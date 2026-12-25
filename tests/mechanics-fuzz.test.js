// Случайные последовательности действий «пользователя» + проверка инвариантов.
//
// Зачем. Точечные тесты проверяют сценарии, которые придумал автор, а баги
// живут на стыках механик («ручной Факт» × «Сброс» × «Конец» × снежинка ×
// перезагрузка …). Здесь действия выбираются генератором с фиксированным
// сидом и выполняются настоящими кликами/вводом (tests/sim.js); после КАЖДОГО
// шага проверяется то, что обязано быть верным при любой истории:
//
//   • все числа конечны; «Факт» не отрицателен;
//   • идёт отсчёт не более чем у одного таймера, у замороженного — ни у кого;
//   • Σ целевых пропорций = 1, Σ рекомендаций = 1;
//   • текст «Осталось»/«Факт» на карточке = значению модели;
//   • сохранение времени: Σ положительных остатков включённых задач = всё
//     реально доступное время (допуск — один шаг симулятора; пока нет «долга»
//     и не идёт отсчёт перевыполненной задачи).
//
// Профили различаются набором действий — так редкие стыки получают больше
// шагов, чем в «равномерном» фаззере. При падении в сообщении: профиль, сид,
// шаг и журнал действий — этого достаточно для воспроизведения.
//
// Размер прогона: FUZZ_SEEDS (сидов на профиль, по умолчанию 4) и
// FUZZ_STEPS (шагов, по умолчанию 24).
"use strict";

const test = require("node:test");
const { after } = require("node:test");
const assert = require("node:assert/strict");
const S = require("./sim.js");
const { closeAll } = require("./harness.js");

after(closeAll);

const SEEDS = Number(process.env.FUZZ_SEEDS || 4);
const STEPS = Number(process.env.FUZZ_STEPS || 24);
const WAIT_STEP = 20; // секунд между «сердцебиениями» в wait()

const PROFILES = {
  "ручные правки Факта и Всего": ["fact", "fact", "total", "reset", "refresh", "target", "track", "wait", "wait"],
  "структура: добавить/удалить/цели": ["add", "delete", "fact", "target", "refresh", "track", "wait", "reset"],
  "время: отсчёт, конец дня, ролловер, перезагрузка": ["track", "track", "wait", "wait", "end", "rollover", "reload", "fact", "reset"],
  "снежинки в смеси со всем": ["snow", "snow", "track", "wait", "fact", "reset", "end", "rollover", "reload", "add", "delete", "target"],
};

function violations(ctx) {
  const bad = [];
  ctx.tick();
  const snap = S.snapshot(ctx);
  const scope = ctx.DayAllocation.scope();
  for (const s of snap) {
    for (const k of ["tracked", "planned", "remaining", "rec", "base", "daily"]) {
      if (!Number.isFinite(s[k])) bad.push(`${s.name}.${k} не число`);
    }
    if (s.tracked < -1e-6) bad.push(`${s.name}: Факт < 0 (${s.tracked})`);
    if (s.frozen && s.tracking) bad.push(`${s.name}: отсчёт у замороженного`);
  }
  if (snap.filter(s => s.tracking).length > 1) bad.push("отсчёт идёт у нескольких таймеров");

  const r = S.R(ctx);
  const included = snap.filter(s => !s.frozen);
  const hasDebt = ctx.AppState.getTimers().some(
    t => !scope.frozen.has(t.id) && Math.abs((t.trackedSeconds || 0) - (t.planOffset || 0)) > 1
  );
  const overdueRunning = snap.some(s => s.tracking && s.remaining <= 0);
  if (r > 5 && included.length && scope.scale > 0 && !hasDebt && !overdueRunning) {
    const sum = included.reduce((a, s) => a + Math.max(0, s.remaining), 0);
    if (Math.abs(sum - r) > WAIT_STEP + 2) {
      bad.push(`Σ остатков ${Math.round(sum)} ≠ доступное время ${Math.round(r)}`);
    }
  }
  const rec = snap.reduce((a, s) => a + s.rec, 0);
  if (snap.length && rec !== 0 && Math.abs(rec - 1) > 1e-6) bad.push(`Σ рекомендаций ${rec}`);
  if (Math.abs(ctx.sumTargets() - 1) > 1e-6) bad.push(`Σ целей ${ctx.sumTargets()}`);
  for (const t of ctx.AppState.getTimers()) {
    const shown = ctx.cardText(t, "remaining");
    const model = ctx.Utils.formatTime(ctx.DayAllocation.remaining(t));
    if (shown !== model) bad.push(`${t.name}: на экране «Осталось» ${shown}, в модели ${model}`);
    const tracked = ctx.cardText(t, "tracked");
    if (tracked !== ctx.Utils.formatTime(t.trackedSeconds)) bad.push(`${t.name}: на экране «Факт» ${tracked}`);
  }
  return bad;
}

function perform(w, op, rand, state) {
  const timers = Array.from(w.ctx.AppState.getTimers());
  const t = timers[Math.floor(rand() * timers.length)];
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  switch (op) {
    case "fact": { const v = int(0, 4 * 3600); S.enterFact(w.ctx, t, v); return `Факт ${t.name}=${v}`; }
    case "total": { const v = int(0, 4 * 3600); S.enterTotal(w.ctx, t, v); return `Всего ${t.name}=${v}`; }
    case "track": S.track(w.ctx, t); return `старт/пауза ${t.name}`;
    case "wait": { const v = int(1, 1500); S.wait(w.ctx, v, WAIT_STEP); return `прошло ${v} с`; }
    case "reset": S.resetTimer(w.ctx, t); return `Сброс ${t.name}`;
    case "refresh": S.refreshTimer(w.ctx, t); return `Обновить ${t.name}`;
    case "snow": S.snow(w.ctx, t); return `снежинка ${t.name}`;
    case "target": { const v = int(1, 8) / 10; S.editTarget(w.ctx, t, v); return `цель ${t.name}=${v}`; }
    case "end": { const h = int(1, 8); S.setEndIn(w.ctx, h); return `Конец через ${h} ч`; }
    case "add":
      if (timers.length >= 6) return "добавить (пропуск: много задач)";
      S.addViaUi(w.ctx, "N" + state.counter++, 0.2);
      return "добавить задачу";
    case "delete":
      if (timers.length <= 1) return "удалить (пропуск: последняя)";
      S.deleteTimer(w.ctx, t);
      return `удалить ${t.name}`;
    case "rollover": S.rollover(w.ctx); return "наступил «Конец» (ролловер)";
    case "reload": w.ctx = S.reload(w.ctx); return "перезагрузка страницы";
    default: throw new Error("неизвестное действие " + op);
  }
}

for (const [profile, ops] of Object.entries(PROFILES)) {
  test(`фаззер [${profile}]: инварианты на любой истории (${SEEDS} сидов × ${STEPS} шагов)`, () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rand = S.rng(seed * 7919 + profile.length);
      const n = 2 + Math.floor(rand() * 3);
      const w = S.build({
        weights: Array.from({ length: n }, () => 1 + Math.floor(rand() * 4)),
        hours: 2 + Math.floor(rand() * 6),
      });
      const log = [];
      const state = { counter: 100 };
      try {
        for (let step = 1; step <= STEPS; step++) {
          const op = ops[Math.floor(rand() * ops.length)];
          log.push(perform(w, op, rand, state));
          const bad = violations(w.ctx);
          assert.deepEqual(
            bad,
            [],
            `профиль «${profile}», сид ${seed}, шаг ${step}\nжурнал:\n  ${log.join("\n  ")}`
          );
        }
      } finally {
        w.ctx.close();
      }
    }
  });
}
