import { appearance, swatches, styles, proportions, maxDesigns, randomLook } from './characters.js';
import { esc } from './markdown.js';
import { t } from './i18n.js';

const label = k => esc(t('wardrobe.' + k));
const tabs = { face: ['skin','eyes','jaw','frames'], hair: ['cut','hair','beard'], outfit: ['outfit','shirt','pants','shoes'], body: proportions.slice(0,2) };

// A drawing is also available on PCs without WebGL.
function flat(canvas, look) {
  const c = canvas.getContext('2d');
  const oval = (x,y,w,h,color) => {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x,y,w,h,0,0,Math.PI*2);
    c.fill();
  };
  c.save();
  c.clearRect(0,0,canvas.width,canvas.height);
  c.translate(canvas.width/2,0);
  c.scale(canvas.height/100,canvas.height/100);
  if (look.cut !== 'bald') oval(0,43,26,['long','waves','bob'].includes(look.cut)?42:31,look.hair);
  oval(0,103,34+look.build*.15,29,look.shirt);
  oval(0,68,10,14,look.skin);
  oval(0,46,19+look.jaw*.04,27,look.skin);
  if (look.cut !== 'bald') oval(0,27,22,look.cut === 'afro'?22:12,look.hair);
  if (look.beard !== 'clean') oval(0,67,13,7,look.hair);
  for (const x of [-9,9]) {
    oval(x,47,2,2.6,look.eyes);
    if (look.frames !== 'none') {
      c.beginPath();
      c.arc(x,47,8,0,Math.PI*2);
      c.lineWidth=1.5;
      c.stroke();
    }
  }
  oval(0,60,5,1.3,'#9b5353');
  c.restore();
}
let preview;
const snapshots = new Map();
export function studioPortrait(i, a) {
  const look = appearance(i, a);
  const key = JSON.stringify(look);
  const old = snapshots.get(a.id);
  if (old?.key === key && old.renderer === preview) return old.src;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 112;
  if (preview) preview(canvas, look);
  else flat(canvas, look);
  const src = canvas.toDataURL();
  snapshots.set(a.id, { key, src, renderer: preview });
  return src;
}

let loading;
export async function preparePortraits() {
  if (!loading) loading = import('./studio-preview.js').then(({ drawPreview }) => {
    const probe = document.createElement('canvas');
    probe.width = probe.height = 32;
    drawPreview(probe, appearance(0));
    preview = drawPreview;
    return true;
  }).catch(() => false);
  return loading;
}

export function startDesign(agent, index, create) {
  const saved = agent.brain?.wardrobe || [];
  const designs = saved.length ? structuredClone(saved) : [{ name: agent.name, look: appearance(index) }];
  designs[0] = { name: agent.name, look: appearance(index, agent) };
  const draft = { designs, index, slot: 0, tab: 'face', angle: -.22, close: true, ...structuredClone(designs[0]) };
  if (create && designs.length < maxDesigns) pick(draft, -1);
  return draft;
}

function pick(draft, slot) {
  draft.slot = slot;
  draft.name = slot === -1 ? '' : draft.designs[slot].name;
  draft.look = slot === -1 ? randomLook() : { ...appearance(draft.index), ...draft.designs[slot].look };
}

export function designPatch(draft) {
  const name = draft.name.trim();
  return { name, wardrobe: [{ name, look: draft.look }, ...draft.designs.filter((_, i) => i !== draft.slot)] };
}

function field(key, look) {
  const val = look[key];
  const title = '<legend>' + label(key) + '</legend>';
  if (styles[key]) return `<fieldset>${title}<div class="studio-options">${styles[key].map(v => `<button type="button" data-choice="${key}" value="${v}" aria-pressed="${v===val}">${label(v)}</button>`).join('')}</div></fieldset>`;
  if (swatches[key]) return `<fieldset>${title}<div class="studio-colors">${swatches[key].map(v => `<button type="button" data-choice="${key}" value="${v}" aria-label="${label(key)} ${v}" style="--swatch:${v}" aria-pressed="${v===val}"></button>`).join('')}<input type="color" aria-label="${label(key)}" data-field="${key}" value="${val}"></div></fieldset>`;
  return `<fieldset>${title}<input type="range" min="0" max="100" data-field="${key}" aria-label="${label(key)}" value="${val}"></fieldset>`;
}

export function renderWardrobe(panel, draft, agents, { exit, change, save }) {
  const d = draft;
  const agent = agents[d.index];
  const role = a => esc(t('roles.' + a.role));
  panel.innerHTML = `<form class="wardrobe">
    <div class="topnav"><button type="button" class="ghost" data-exit>‹ ${label('cancel')}</button>
      <button class="primary" type="submit">${label('save')}</button></div>
    <h2>${label(d.slot < 0 ? 'create' : 'title')}</h2>
    <select aria-label="${label('role')}" data-role>${agents.map((a,i)=>`<option value="${i}" ${i===d.index?'selected':''}>${role(a)} · ${esc(a.name)}</option>`).join('')}</select>
    <div class="mirror"><canvas width="620" height="460" aria-label="${label('preview')}"></canvas>
      <button type="button" data-turn="-1" aria-label="${label('left')}">‹</button>
      <button type="button" data-turn="1" aria-label="${label('right')}">›</button>
      <button type="button" data-distance></button>
    </div>
    ${d.designs.length >= maxDesigns ? `<p class="note">${label('limit')}</p>` : ''}
    <div class="designs"><select aria-label="${label('saved')}" data-saved>
      ${d.designs.map((v,i)=>`<option value="${i}" ${i===d.slot?'selected':''}>${esc(v.name)}</option>`).join('')}
      ${d.designs.length<maxDesigns?`<option value="-1" ${d.slot<0?'selected':''}>＋ ${label('create')}</option>`:''}</select>
      <button type="button" data-shuffle>${label('shuffle')}</button></div>
    <label class="studio-name">${label('name')}<input maxlength="24" data-name required value="${esc(d.name)}" placeholder="${esc(agent.name)}"></label>
    <div class="studio-tabs">${Object.keys(tabs).map(k=>`<button type="button" data-section="${k}">${label(k)}</button>`).join('')}</div>
    <div class="studio-fields"></div>
    <button type="button" class="ghost" data-reset>${label('reset')}</button>
    <p class="note">${label('hint')}</p>
  </form>`;
  const form = panel.querySelector('form');
  const find = sel => form.querySelector(sel);
  const canvas = find('canvas');
  const draw = () => {
    if (!form.isConnected) return;
    if (preview) preview(canvas,d.look,d.angle,d.close);
    else flat(canvas,d.look);
    for (const b of form.querySelectorAll('[data-turn],[data-distance]')) b.hidden = !preview;
    find('[data-distance]').textContent = t(d.close ? 'wardrobe.body' : 'wardrobe.face');
  };
  function controls() {
    for (const b of form.querySelectorAll('[data-section]')) b.setAttribute('aria-pressed', b.dataset.section === d.tab);
    find('.studio-fields').innerHTML = tabs[d.tab].map(k=>field(k,d.look)).join('');
    draw();
  }
  controls();
  if (!preview) preparePortraits().then(draw);
  let drag;
  canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); drag = e.clientX; };
  canvas.onpointermove = e => {
    if (drag == null) return;
    d.angle += (e.clientX-drag)*.016;
    drag = e.clientX;
    draw();
  };
  canvas.onlostpointercapture = () => { drag = null; };
  form.oninput = ({target:b}) => {
    if (b.hasAttribute('data-name')) {
      d.name = b.value;
      b.setCustomValidity(d.name.trim() ? '' : t('wardrobe.name'));
    }
    const key = b.dataset.field;
    if (!key) return;
    d.look[key] = b.type==='range' ? b.valueAsNumber : b.value;
    for (const chip of b.parentElement.querySelectorAll('[data-choice]')) chip.setAttribute('aria-pressed',chip.value===b.value);
    draw();
  };
  find('[data-role]').onchange = e => change(+e.target.value, d.slot<0);
  find('[data-saved]').onchange = e => {
    pick(d,+e.target.value);
    renderWardrobe(panel,d,agents,{exit,change,save});
  };
  form.onclick = e => {
    const b = e.target.closest('button');
    if (!b || b.type==='submit') return;
    const k = b.dataset;
    if ('exit' in k) return exit();
    if ('distance' in k) d.close = !d.close;
    if (k.turn) d.angle += +k.turn*Math.PI/6;
    if ('reset' in k) d.look = appearance(d.index);
    if ('shuffle' in k) d.look = randomLook();
    if (k.section) {
      d.tab = k.section;
      d.close = ['face','hair'].includes(d.tab);
    }
    if (k.choice) {
      d.look[k.choice] = b.value;
      for (const chip of b.parentElement.querySelectorAll('[data-choice]')) chip.setAttribute('aria-pressed',chip===b);
      const color = b.parentElement.querySelector('input');
      if (color) color.value = b.value;
      draw();
    } else controls();
  };
  form.onsubmit = async e => {
    e.preventDefault();
    if (!d.name.trim() || d.saving) return;
    d.saving = true;
    const button = find('[type=submit]');
    button.disabled = true;
    try { await save(designPatch(d)); }
    finally { d.saving = false; button.disabled = false; }
  };
}
