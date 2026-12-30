const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const dataFiles = [...html.matchAll(/<script src='(data-[^']+\.js)'/g)].map(m => m[1]);

class Element {
  constructor() {
    this.children = [];
    this.attrs = {};
    this.textContent = '';
    this.hidden = false;
    this.offsetWidth = 100;
    this.events = new Map();
    const classes = new Set();
    this.classList = {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      contains: c => classes.has(c),
    };
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k === 'class') for (const c of v.split(/\s+/)) this.classList.add(c);
  }
  getAttribute(k) { return this.attrs[k]; }
  appendChild(child) { this.children.push(child); child.parentNode = this; }
  remove() {
    this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  set innerHTML(value) { this.children = []; }
  addEventListener(name, cb) { this.events.set(name, cb); }
  click() { if (!this.disabled) this.events.get('click')?.(); }
}

function setup({records, reduced = false, random = 0.75} = {}) {
  const els = Object.fromEntries([
    'radar', 'ttx', 'genBtn', 'card', 'name', 'year', 'nato', 'desc', 'counter', 'trackChip',
  ].map(id => [id, new Element()]));
  els.card.hidden = true;
  const animation = {
    currentTime: 0,
    playState: 'running',
    pause() { this.playState = 'paused'; },
    play() { this.playState = 'running'; },
  };
  const beam = { animate: () => animation };
  const doc = {
    hidden: false,
    getElementById: id => els[id],
    querySelector: () => beam,
    createElementNS: () => new Element(),
    createElement: () => new Element(),
    addEventListener(name, cb) { this[name] = cb; },
  };
  const motion = {
    matches: reduced,
    addEventListener(name, cb) { this[name] = cb; },
  };
  const queue = new Map();
  let frameId = 0;
  let now = 0;
  const math = Object.create(Math);
  math.random = () => random;
  const ctx = vm.createContext({
    window: { matchMedia: () => motion, ...(records === undefined ? {} : { STATIONS: records }) },
    document: doc,
    Math: math,
    console: { warn() {} },
    requestAnimationFrame: cb => { queue.set(++frameId, cb); return frameId; },
    cancelAnimationFrame: id => queue.delete(id),
  });
  if (records === undefined) {
    for (const file of dataFiles) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), ctx);
  }
  vm.runInContext(app, ctx);
  function advance(dt) {
    now += dt;
    if (animation.playState === 'running') animation.currentTime += dt;
    const callbacks = [...queue.values()];
    queue.clear();
    callbacks.forEach(cb => cb(now));
  }
  return { els, queue, animation, motion, doc, advance, count: ctx.window.STATIONS.length };
}

test('все станции загружаются без пропусков; пустой радар не запускает JS-цикл', () => {
  const { els, queue, count, animation, advance } = setup();
  assert.ok(count > 0);
  assert.equal(els.counter.textContent, 'В базе станций: ' + count);
  assert.equal(queue.size, 0);
  advance(1000);
  assert.equal(animation.currentTime, 1000);
});

test('цель обнаруживается при пересечении 0° лучом, не раньше', () => {
  const { els, animation, advance } = setup();
  animation.currentTime = 9800;
  els.genBtn.click();
  const target = els.radar.children[0];
  assert.equal(target.classList.contains('pending'), true);
  advance(100);
  assert.equal(target.classList.contains('pending'), true);
  advance(150);
  assert.equal(target.classList.contains('pending'), false);
  assert.equal(target.children[0].getAttribute('points').trim().split(/\s+/).length, 2);
});

test('генерация карточек: нет немедленных повторов, максимум 12 целей', () => {
  const { els } = setup();
  let last;
  for (let i = 0; i < 26; i++) {
    els.genBtn.click();
    assert.notEqual(els.name.textContent, last);
    last = els.name.textContent;
  }
  assert.equal(els.card.hidden, false);
  assert.equal(els.radar.children.length, 12);
  assert.match(els.counter.textContent, /Показано: 26.*12 \/ 12/);
});

test('25 минут имитации: трасса ограничена 48 точками истории, цель не выходит за границы', () => {
  const { els, advance } = setup();
  els.genBtn.click();
  for (let i = 0; i < 6000; i++) advance(250);
  const points = els.radar.children[0].children[0].getAttribute('points').trim().split(/\s+/);
  assert.equal(points.length, 49); // история и текущая точка
  for (const p of points) {
    const [x, y] = p.split(',').map(Number);
    const radius = Math.hypot(x - 50, y - 50);
    assert.ok(radius >= 7.28 && radius <= 44.02);
  }
});

test('скрытая вкладка останавливает развёртку и JS-цикл; возврат возобновляет их', () => {
  const { els, doc, queue, animation, advance } = setup();
  els.genBtn.click();
  doc.hidden = true;
  doc.visibilitychange();
  assert.equal(animation.playState, 'paused');
  assert.equal(queue.size, 0);
  const before = animation.currentTime;
  advance(60000);
  assert.equal(animation.currentTime, before);
  doc.hidden = false;
  doc.visibilitychange();
  assert.equal(animation.playState, 'running');
  assert.equal(queue.size, 1);
});

test('уменьшенное движение отключает развёртку и сразу отображает цели', () => {
  const { els, motion, queue, animation } = setup({reduced: true});
  els.genBtn.click();
  assert.equal(queue.size, 0);
  assert.equal(animation.playState, 'paused');
  assert.equal(els.radar.children[0].classList.contains('pending'), false);
  motion.matches = false;
  motion.change();
  assert.equal(queue.size, 1);
  assert.equal(animation.playState, 'running');
  motion.matches = true;
  motion.change();
  assert.equal(queue.size, 0);
});

test('некорректные записи и дубликаты пропускаются, одна запись не ломает генератор', () => {
  const { els } = setup({records: [
    {name: 'Тест', year: '2000', desc: 'Описание'},
    {name: ' тест ', year: '2000', desc: 'Дубликат'},
    {name: 'Брак', year: 42, desc: 'Ошибка'},
    {name: 'Брак ТТХ', year: '1999', desc: 'Ошибка', ttx: [['Поле']]},
  ]});
  assert.match(els.counter.textContent, /В базе станций: 1.*Пропущено: 3/);
  els.genBtn.click();
  els.genBtn.click();
  assert.equal(els.name.textContent, 'Тест');
  assert.equal(els.ttx.hidden, true);
  assert.equal(els.nato.hidden, true);
});

test('пустая база не оставляет рабочую кнопку без результата', () => {
  const { els } = setup({records: []});
  assert.equal(els.genBtn.disabled, true);
  assert.match(els.counter.textContent, /База станций недоступна/);
});
