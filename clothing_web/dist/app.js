'use strict';

const categories = {
  Blouses_Shirts: 'Blouses & shirts',
  Dresses: 'Dresses',
  Pants: 'Pants',
  Shorts: 'Shorts',
  Sweaters: 'Sweaters',
  Tees_Tanks: 'T-shirts & tank tops',
};
const keys = Object.keys(categories);
const supported = ['image/jpeg', 'image/png', 'image/webp'];
const get = id => document.getElementById(id);
const fileInput = get('file');
const stage = get('stage');
const frame = get('image-frame');
const image = get('preview');
const run = get('run');
const state = {file: null, url: null, width: 0, height: 0, whole: null, regions: [], active: null, request: null, serial: 0};
let gesture = null;
let uploadSerial = 0;

function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label !== undefined) node.textContent = label;
  return node;
}

const scoreRows = Object.fromEntries(keys.map(key => {
  const row = element('li');
  const labels = element('div', 'score-row');
  const score = element('span', 'score-value', '—');
  labels.append(element('span', '', categories[key]), score);
  const meter = element('div', 'meter');
  const fill = element('span');
  meter.setAttribute('aria-hidden', 'true');
  meter.append(fill);
  row.append(labels, meter);
  get('score-list').append(row);
  return [key, {row, score, fill}];
}));

function percent(value) { return `${(value * 100).toFixed(1)}%`; }
function bestCategory(scores) {
  return keys.reduce((best, key) => scores[key] > scores[best] ? key : best);
}

function status(message, error = false) {
  get('status').textContent = message;
  get('status').classList.toggle('error', error);
}

function locate(box, rect) {
  box.style.left = `${rect.left * 100}%`;
  box.style.top = `${rect.top * 100}%`;
  box.style.width = `${(rect.right - rect.left) * 100}%`;
  box.style.height = `${(rect.bottom - rect.top) * 100}%`;
}

function showScores() {
  const scores = state.active ? state.active.scores : state.whole;
  const winner = scores ? bestCategory(scores) : null;
  get('scope').textContent = state.active ? `Box ${state.active.id}` : 'Whole photo';
  get('best').hidden = !scores;
  if (winner) {
    get('best-name').textContent = categories[winner];
    get('best-score').textContent = percent(scores[winner]);
  }
  for (const key of keys) {
    const {row, score, fill} = scoreRows[key];
    row.classList.toggle('winner', key === winner);
    score.textContent = scores ? percent(scores[key]) : '—';
    fill.style.width = scores ? `${scores[key] * 100}%` : '0';
  }
  get('results-note').textContent = scores
    ? 'Scores show how strongly the model favors each category.'
    : 'Run the model to see scores for each category.';
}

function renderRegions() {
  const overlays = get('overlays');
  const chips = get('regions');
  overlays.replaceChildren();
  chips.replaceChildren();
  get('region-tools').hidden = state.regions.length === 0;
  if (state.regions.length) {
    const whole = element('button', 'region-chip', 'Whole photo');
    whole.type = 'button';
    whole.setAttribute('aria-pressed', String(state.active === null));
    whole.addEventListener('click', () => selectRegion(null));
    chips.append(whole);
  }
  for (const region of state.regions) {
    const winner = region.scores ? bestCategory(region.scores) : null;
    const title = winner ? `${categories[winner]} · ${percent(region.scores[winner])}` : `Box ${region.id}`;
    const box = element('div', `box${state.active === region ? ' active' : ''}${winner ? '' : ' pending'}`);
    locate(box, region.rect);
    box.append(element('span', 'box-label', title));
    overlays.append(box);
    const chip = element('button', 'region-chip', winner ? `Box ${region.id} · ${categories[winner]}` : title);
    chip.type = 'button';
    chip.setAttribute('aria-pressed', String(state.active === region));
    chip.addEventListener('click', () => selectRegion(region));
    chips.append(chip);
  }
  const badge = get('photo-tag');
  badge.hidden = !!state.active || !state.whole;
  if (state.whole) {
    const winner = bestCategory(state.whole);
    badge.textContent = `Whole photo · ${categories[winner]} ${percent(state.whole[winner])}`;
  }
}

function refresh() {
  run.disabled = !state.file || !!state.request;
  run.setAttribute('aria-busy', String(!!state.request));
  get('run-label').textContent = state.request ? 'Running…' : 'Run model';
  showScores();
  renderRegions();
}

function selectRegion(region) {
  state.active = region;
  refresh();
  if (!state.request) {
    status(region ? (region.scores ? `Showing scores for box ${region.id}.` : `Box ${region.id} is selected. Run the model to classify it.`)
      : 'Drag a box around a garment to classify just that area.');
  }
}

function fitPreview() {
  if (!state.width) return;
  const scale = Math.min((stage.clientWidth - 16) / state.width, (stage.clientHeight - 16) / state.height);
  frame.style.width = `${Math.max(1, state.width * scale)}px`;
  frame.style.height = `${Math.max(1, state.height * scale)}px`;
}

async function showFile(file) {
  const sequence = ++uploadSerial;
  if (!file) return;
  if ((!supported.includes(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) || file.size > 16 * 1024 * 1024) {
    status('Choose a JPEG, PNG or WebP photo under 16 MB.', true);
    return;
  }
  const url = URL.createObjectURL(file);
  const probe = new Image();
  probe.src = url;
  try {
    await probe.decode();
  } catch {
    URL.revokeObjectURL(url);
    if (sequence === uploadSerial) status('This photo could not be opened. Choose a different file.', true);
    return;
  }
  if (sequence !== uploadSerial) {
    URL.revokeObjectURL(url);
    return;
  }
  if (probe.naturalWidth * probe.naturalHeight > 50_000_000) {
    URL.revokeObjectURL(url);
    status('This photo is over 50 megapixels. Resize it and try again.', true);
    return;
  }
  state.request?.abort();
  if (state.url) URL.revokeObjectURL(state.url);
  Object.assign(state, {file, url, width: probe.naturalWidth, height: probe.naturalHeight,
    regions: [], whole: null, active: null, request: null, serial: 0});
  gesture = null;
  get('draft').hidden = true;
  image.src = url;
  get('empty').hidden = true;
  get('replace').hidden = false;
  get('photo-name').hidden = false;
  get('photo-name').textContent = file.name;
  frame.hidden = false;
  stage.classList.add('has-photo');
  fitPreview();
  refresh();
  status('Run the whole photo, or drag a box around one garment.');
}

function point(event) {
  const size = frame.getBoundingClientRect();
  const clamp = value => Math.max(0, Math.min(1, value));
  return {x: clamp((event.clientX - size.left) / size.width), y: clamp((event.clientY - size.top) / size.height)};
}

function rectangle(first, last) {
  return {left: Math.min(first.x, last.x), top: Math.min(first.y, last.y),
    right: Math.max(first.x, last.x), bottom: Math.max(first.y, last.y)};
}

frame.addEventListener('pointerdown', event => {
  if (gesture || !event.isPrimary || event.button !== 0) return;
  gesture = {start: point(event), id: event.pointerId};
  frame.setPointerCapture(event.pointerId);
});

frame.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId) return;
  const bounds = rectangle(gesture.start, point(event));
  const draft = get('draft');
  locate(draft, bounds);
  draft.hidden = (bounds.right - bounds.left) * frame.clientWidth < 4 || (bounds.bottom - bounds.top) * frame.clientHeight < 4;
});

frame.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  const stop = point(event);
  const bounds = rectangle(gesture.start, stop);
  gesture = null;
  get('draft').hidden = true;
  if ((bounds.right - bounds.left) * frame.clientWidth < 12 || (bounds.bottom - bounds.top) * frame.clientHeight < 12) {
    const hit = state.regions.findLast(({rect}) => rect.left <= stop.x && stop.x <= rect.right && rect.top <= stop.y && stop.y <= rect.bottom);
    if (hit) selectRegion(hit);
    return;
  }
  if (state.active && !state.active.scores && !state.request) {
    state.active.rect = bounds;
    selectRegion(state.active);
  } else {
    const region = {id: ++state.serial, rect: bounds, scores: null};
    state.regions.push(region);
    selectRegion(region);
  }
});

for (const name of ['pointercancel', 'lostpointercapture']) {
  frame.addEventListener(name, event => {
    if (gesture?.id === event.pointerId) {
      gesture = null;
      get('draft').hidden = true;
    }
  });
}

async function classify() {
  if (!state.file || state.request) return;
  const scope = state.active;
  const controller = new AbortController();
  state.request = controller;
  const headers = {'Content-Type': 'application/octet-stream'};
  if (scope) {
    const {left, top, right, bottom} = scope.rect;
    headers['X-Crop'] = [left, top, right, bottom].join(',');
  }
  status(scope ? `Running on box ${scope.id}…` : 'Running on the whole photo…');
  refresh();
  try {
    const response = await fetch('/api/predict', {method: 'POST', headers, body: state.file, signal: controller.signal});
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'The model could not process this photo.');
    if (!keys.every(key => Number.isFinite(body.scores?.[key]))) throw new Error('The model returned incomplete scores.');
    if (state.request !== controller) return;
    if (scope) scope.scores = body.scores;
    else state.whole = body.scores;
    const best = bestCategory(body.scores);
    status(`${scope ? `Box ${scope.id}` : 'Whole photo'}: ${categories[best]} ${percent(body.scores[best])}.`);
  } catch (error) {
    if (state.request === controller) {
      status(error instanceof TypeError ? 'Can’t reach the model. Check the local server window.' : error.message, true);
    }
  } finally {
    if (state.request === controller) {
      state.request = null;
      refresh();
    }
  }
}

for (const id of ['choose', 'replace']) get(id).addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  showFile(fileInput.files[0]);
  fileInput.value = '';
});
run.addEventListener('click', classify);
get('clear').addEventListener('click', () => {
  state.regions = [];
  state.serial = 0;
  selectRegion(null);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && state.active) selectRegion(null);
});
stage.addEventListener('dragover', event => {
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  stage.classList.add('dragging');
});
stage.addEventListener('dragleave', event => {
  if (!stage.contains(event.relatedTarget)) stage.classList.remove('dragging');
});
stage.addEventListener('drop', event => {
  event.preventDefault();
  stage.classList.remove('dragging');
  showFile(event.dataTransfer.files[0]);
});
new ResizeObserver(fitPreview).observe(stage);
