// Мобильная вёрстка: проверки по тексту стилей `index.html`.
//
// jsdom не считает медиа-запросы, поэтому правила для телефона проверяются
// статически: из CSS вырезаются блоки `@media …` и в них ищутся нужные
// объявления. Это защита от «тихой» потери адаптива (iOS показывал страницу
// как десктопную: не было <meta viewport>, кнопки по 22–25 px).
//
// Реальный отрисованный вид проверяется вручную (мобильный Chromium 390×844);
// настоящего Safari на стенде нет.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { INDEX_PATH } = require("./harness.js");

const html = fs.readFileSync(INDEX_PATH, "utf8");
const css = (html.match(/<style[^>]*>([\s\S]*?)<\/style>/) || [])[1] || "";

/** Тело блока `@media <query> { … }` (с учётом вложенных скобок). */
function mediaBlock(query) {
  const start = css.indexOf(`@media ${query}`);
  if (start < 0) return null;
  let i = css.indexOf("{", start);
  let depth = 0;
  const from = i + 1;
  for (; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(from, i);
  }
  return null;
}

/** Объявления правила с точным списком селекторов внутри блока. */
function rule(block, selectorStart) {
  const at = block.indexOf(selectorStart);
  if (at < 0) return null;
  const open = block.indexOf("{", at);
  return block.slice(open + 1, block.indexOf("}", open));
}

const px = (declarations, prop) => {
  const m = new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*(\\d+(?:\\.\\d+)?)px`).exec(declarations || "");
  return m ? Number(m[1]) : null;
};

test("мобильные: <meta viewport> задаёт ширину устройства (иначе iOS рисует «десктоп» 980 px)", () => {
  const tag = (html.match(/<meta[^>]*name=["']viewport["'][^>]*>/) || [])[0] || "";
  assert.match(tag, /width=device-width/);
  assert.match(tag, /initial-scale=1/);
  assert.doesNotMatch(tag, /user-scalable=no|maximum-scale=1(?![0-9])/, "масштабирование пальцами не запрещаем (доступность)");
});

test("мобильные: на сенсорных экранах кнопки и поля не меньше 40 px", () => {
  const block = mediaBlock("(pointer: coarse)");
  assert.ok(block, "есть блок @media (pointer: coarse)");
  assert.ok(px(rule(block, "button {"), "min-height") >= 40, "общие кнопки");
  const small = rule(block, ".compact-toggle");
  assert.ok(px(small, "min-width") >= 40 && px(small, "min-height") >= 40, "стрелки, раскрытие, снежинка");
  assert.ok(px(rule(block, 'input[type="number"],'), "height") >= 40, "поля ввода");
});

test("мобильные: на узком экране шрифт полей 16 px (iOS не увеличивает страницу при фокусе)", () => {
  const block = mediaBlock("(max-width: 560px)");
  assert.ok(block, "есть блок @media (max-width: 560px)");
  assert.ok(px(rule(block, 'input[type="number"],'), "font-size") >= 16);
});

test("мобильные: на узком экране панель не липнет, окна не шире экрана, поля времени не обрезаются", () => {
  const block = mediaBlock("(max-width: 560px)");
  assert.match(rule(block, "#globalControls"), /position:\s*static/);
  assert.ok(px(rule(block, "#scheduleStart"), "width") >= 100, "ширина поля времени");
  assert.match(rule(block, "#modalBox {"), /max-width:\s*9\dvw/);
});

test("десктоп не затронут: панель управления липкая вне медиа-запросов", () => {
  const withoutMedia = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  const panel = rule(withoutMedia, "#globalControls");
  assert.match(panel, /position:\s*sticky/);
});
