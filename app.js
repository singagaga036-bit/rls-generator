// app.js — логика генератора: анимация радара и карточка станции
(() => {
'use strict';

const rawStations = Array.isArray(window.STATIONS) ? window.STATIONS : [];
const seen = new Set();
const isText = value => typeof value === 'string' && value.trim().length > 0;
const stations = rawStations.filter(s => {
  if (!s || !isText(s.name) || !isText(s.year) || !isText(s.desc)) return false;
  if (s.nato != null && typeof s.nato !== 'string') return false;
  if (s.ttx != null && (!Array.isArray(s.ttx) || s.ttx.some(row =>
    !Array.isArray(row) || row.length !== 2 || !row.every(isText)))) return false;
  const key = s.name.trim().replace(/\s+/g, ' ').toLowerCase();
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
});
const rejectedCount = rawStations.length - stations.length;
if (rejectedCount) console.warn('Некорректных или повторяющихся станций пропущено:', rejectedCount);

let lastIndex = -1;
let shownCount = 0;
const el = id => document.getElementById(id);

function pad2(n) { return String(n).padStart(2, '0'); }

// ===== Цели на индикаторе =====
const NS = 'http://www.w3.org/2000/svg';
const svg = el('radar');
const targets = [];
let nextTrack = 0;
const DEAD_R = 5.3; // радиус мёртвой воронки
const MAX_TARGETS = 12;
const TRAIL_LIMIT = 48;
const MIN_R = DEAD_R + 2;
const MAX_R = 44;

function bearingOf(t) {
  return (Math.atan2(t.x - 50, 50 - t.y) * 180 / Math.PI + 360) % 360;
}

function draw(t) {
  t.dot.setAttribute('cx', t.x.toFixed(2));
  t.dot.setAttribute('cy', t.y.toFixed(2));
  const r = t.heading * Math.PI / 180;
  t.ray.setAttribute('x1', t.x.toFixed(2));
  t.ray.setAttribute('y1', t.y.toFixed(2));
  t.ray.setAttribute('x2', (t.x + Math.cos(r) * 5).toFixed(2));
  t.ray.setAttribute('y2', (t.y + Math.sin(r) * 5).toFixed(2));
  t.label.setAttribute('x', (t.x + 1.8).toFixed(2));
  t.label.setAttribute('y', (t.y - 1.5).toFixed(2));
  let pts = '';
  for (let i = 0; i < t.trail.length; i++) {
    pts += t.trail[i][0].toFixed(2) + ',' + t.trail[i][1].toFixed(2) + ' ';
  }
  pts += t.x.toFixed(2) + ',' + t.y.toFixed(2);
  t.poly.setAttribute('points', pts);
}

function addTarget() {
  nextTrack++;
  const num = pad2(((nextTrack - 1) % 50) + 1);
  // цель появляется в любой точке радара, но вне мёртвой воронки
  const ang = Math.random() * Math.PI * 2;
  const rad = MIN_R + Math.random() * (MAX_R - MIN_R);
  const t = {
    x: 50 + rad * Math.cos(ang),
    y: 50 + rad * Math.sin(ang),
    heading: Math.random() * 360,
    speed: 1.6 + Math.random() * 1.4,
    trail: [],
    num: num,
    bearing: 0,
    coolUntil: 0,
    pending: true // белая, пока луч её не пройдёт
  };
  t.bearing = bearingOf(t);

  const g = document.createElementNS(NS, 'g');
  g.setAttribute('class', 'pending');
  const poly = document.createElementNS(NS, 'polyline');
  poly.setAttribute('class', 'trail');
  const ray = document.createElementNS(NS, 'line');
  ray.setAttribute('class', 'course');
  const dot = document.createElementNS(NS, 'circle');
  dot.setAttribute('class', 'dot');
  dot.setAttribute('r', '0.75');
  const label = document.createElementNS(NS, 'text');
  label.setAttribute('class', 'tnum');
  label.textContent = num;
  g.appendChild(poly);
  g.appendChild(ray);
  g.appendChild(dot);
  g.appendChild(label);
  svg.appendChild(g);

  t.g = g;
  t.poly = poly;
  t.ray = ray;
  t.dot = dot;
  t.label = label;
  targets.push(t);
  draw(t);

  while (targets.length > MAX_TARGETS) {
    const old = targets.shift();
    old.g.remove();
  }
  if (motionPreference.matches) markDetected(t);
  else startTracking();
  return num;
}

function step(t) {
  t.trail.push([t.x, t.y]);
  if (t.trail.length > TRAIL_LIMIT) t.trail.shift();
  t.heading += (Math.random() - 0.5) * 26;
  const r = t.heading * Math.PI / 180;
  t.x += Math.cos(r) * t.speed;
  t.y += Math.sin(r) * t.speed;
  const dx = t.x - 50;
  const dy = t.y - 50;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d > MAX_R || d < MIN_R) {
    const outward = d > 0 ? Math.atan2(dy, dx) : r;
    const boundary = d > MAX_R ? MAX_R : MIN_R;
    t.x = 50 + boundary * Math.cos(outward);
    t.y = 50 + boundary * Math.sin(outward);
    t.heading = outward * 180 / Math.PI + (d > MAX_R ? 180 : 0)
      + (Math.random() - 0.5) * 40;
  }
  t.bearing = bearingOf(t);
  draw(t);
}

// ===== Развёртка: один оборот за 10 секунд (6 об/мин) =====
// Луч вращает браузер, а логика берёт время из той же анимации.
const beamEl = document.querySelector('.beam');
const PERIOD = 10000;
const COOLDOWN = 8000;
const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
const beamAnimation = beamEl.animate(
  [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
  { duration: PERIOD, iterations: Infinity, easing: 'linear' }
);
let frameId = null;
let lastSweepTime = null;

function markDetected(t) {
  if (!t.pending) return;
  t.pending = false;
  t.g.classList.remove('pending');
}

function sweepTime() {
  return Number(beamAnimation.currentTime) || 0;
}

function startTracking() {
  if (frameId !== null || document.hidden || motionPreference.matches || !targets.length) return;
  lastSweepTime = sweepTime();
  frameId = requestAnimationFrame(frame);
}

function stopTracking() {
  if (frameId !== null) cancelAnimationFrame(frameId);
  frameId = null;
  lastSweepTime = null;
}

function frame(now) {
  frameId = null;
  if (document.hidden || motionPreference.matches || !targets.length) {
    lastSweepTime = null;
    return;
  }

  const currentTime = sweepTime();
  const elapsed = currentTime - lastSweepTime;
  // После длинной паузы не проигрываем пропущенные обороты.
  if (elapsed > 0 && elapsed < PERIOD) {
    const lastAngle = (lastSweepTime % PERIOD) / PERIOD * 360;
    const delta = elapsed / PERIOD * 360;
    for (const t of targets) {
      if (now < t.coolUntil) continue;
      // Угол от предыдущего положения луча до цели по часовой стрелке.
      const distance = (t.bearing - lastAngle + 360) % 360;
      if (distance <= delta) {
        markDetected(t);
        step(t);
        t.coolUntil = now + COOLDOWN;
      }
    }
  }
  lastSweepTime = currentTime;
  frameId = requestAnimationFrame(frame);
}

function syncAnimation() {
  if (document.hidden || motionPreference.matches) {
    stopTracking();
    beamAnimation.pause();
    if (motionPreference.matches) {
      beamAnimation.currentTime = 0;
      targets.forEach(markDetected);
    }
  } else {
    beamAnimation.play();
    startTracking();
  }
}

document.addEventListener('visibilitychange', syncAnimation);
motionPreference.addEventListener('change', syncAnimation);
syncAnimation();

// ===== Табличка тактико-технических характеристик =====
function renderTtx(s) {
  const ttx = el('ttx');
  ttx.innerHTML = '';
  const rows = s.ttx || [];
  if (rows.length === 0) {
    ttx.hidden = true;
    return;
  }
  ttx.hidden = false;
  for (let i = 0; i < rows.length; i++) {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.textContent = rows[i][0];
    const td = document.createElement('td');
    td.textContent = rows[i][1];
    tr.appendChild(th);
    tr.appendChild(td);
    ttx.appendChild(tr);
  }
}

// ===== Карточка станции =====
function generate() {
  if (stations.length === 0) return;
  const avoidLast = stations.length > 1 && lastIndex >= 0;
  let i = Math.floor(Math.random() * (stations.length - Number(avoidLast)));
  if (avoidLast && i >= lastIndex) i++;
  lastIndex = i;
  shownCount++;
  const s = stations[i];
  el('name').textContent = s.name;
  el('year').textContent = 'Год создания: ' + s.year;
  const nato = el('nato');
  if (s.nato) {
    nato.textContent = 'НАТО: ' + s.nato;
    nato.hidden = false;
  } else {
    nato.textContent = '';
    nato.hidden = true;
  }
  el('desc').textContent = s.desc || '';
  renderTtx(s);
  const num = addTarget();
  el('trackChip').textContent = 'Трасса № ' + num;
  const card = el('card');
  card.hidden = false;
  card.classList.remove('reveal');
  void card.offsetWidth;
  card.classList.add('reveal');
  updateCounter();
}

function updateCounter() {
  if (!stations.length) {
    el('genBtn').disabled = true;
    el('counter').textContent = 'База станций недоступна. Обновите страницу.';
    return;
  }
  let text = 'В базе станций: ' + stations.length;
  if (shownCount) text += ' · Показано: ' + shownCount + ' · На экране: ' + targets.length + ' / ' + MAX_TARGETS;
  if (rejectedCount) text += ' · Пропущено: ' + rejectedCount;
  el('counter').textContent = text;
}

el('genBtn').addEventListener('click', generate);
updateCounter();
})();
