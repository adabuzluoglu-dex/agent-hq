// The cards of the 3D headquarters: click a thing or a person and what can be
// done with it opens right there, in the world: a task for whoever the thing
// belongs to, a place of Agent HQ, a switch, someone to send. What each thing
// is for is in world-things.js; the 3D view finds what was clicked
// (world3d-items.js); this draws the card and does it. WalkHud is what's on
// the screen while one walks about (world3d-walk.js).
//
// Everything the card needs from the interface comes in `deps` (ui.js): the
// words, the agents, how a task is sent. So it holds no state of the app's own.

import { PLACES, THINGS } from './world-things.js';

// Where someone can be sent from their own card: a tag of the plan's spots, and the room it's in.
const ROOMS = [['couch', 'hall'], ['ale', 'tavern'], ['read', 'library'], ['war', 'warroom'], ['console', 'vault'], ['admire', 'treasury'], ['tinker', 'forge']];
const ROOM_ICON = { hall: '🛋️', tavern: '☕', library: '📚', warroom: '🤝', vault: '🔮', treasury: '🪙', forge: '🔧' };
const DO_ICON = { rest: '💤', wardrobe: '🧥', answer: '❗', clear: '🧹', coffee: '☕', water: '💧', spin: '🌀', paint: '🖌️', wave: '👋' };

export class WorldCard {
  constructor(deps) {
    Object.assign(this, deps); // { el, game, t, esc, icon, agents, features, portrait, small, …actions }
    this.on = null; // what it's open on: { thing } or { person }
    this.who = ''; // the agent chosen for a task
    this.mode = ''; // '': the card itself; 'who': choosing whom to send; 'where': where to send someone
    this.el.addEventListener('click', (e) => this.click(e));
    this.el.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submit(e.target);
    });
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.close();
      }
      // (Enter sends, Shift+Enter is a new line)
      if (e.key === 'Enter' && !e.shiftKey && e.target.matches('textarea')) {
        e.preventDefault();
        e.target.form.requestSubmit();
      }
    });
  }

  get view() {
    return this.game.view3d;
  }

  agent(id) {
    return this.agents().find((a) => a.id === id);
  }

  // The agent a thing belongs to: its office's.
  ownerOf(thing) {
    return thing.office === undefined ? null : this.agents().find((a) => a.office === thing.office) || null;
  }

  // Its name, with its owner's when it has one ("Nova's desk").
  nameOf(thing) {
    return this.t(`w3.t.${thing.key}`, { name: this.ownerOf(thing)?.name || '' });
  }

  // ---------- opening and closing ----------

  show(on) {
    if (!on || !(on.thing || on.person)) {
      this.close();
      return;
    }
    const same = on.thing ? this.on?.thing === on.thing : this.on?.person === on.person;
    if (same) {
      this.close();
      return;
    }
    this.on = on.thing ? { thing: on.thing } : { person: on.person };
    this.mode = '';
    this.who = on.thing ? this.askOf(on.thing) : on.person.r.id;
    this.view?.hold(this.on);
    this.draw();
    this.el.hidden = false;
    this.el.classList.toggle('low', Boolean(this.view?.walker) || this.small());
    this.place();
    if (this.view?.walker && document.pointerLockElement) document.exitPointerLock();
    // (with a keyboard there, one can write at once)
    if (matchMedia('(hover: hover)').matches) this.el.querySelector('textarea')?.focus({ preventScroll: true });
    this.play('click');
    this.follow();
  }

  close() {
    if (!this.on) return;
    this.on = null;
    this.mode = '';
    this.el.hidden = true;
    this.el.innerHTML = '';
    this.view?.hold(null);
    cancelAnimationFrame(this.raf);
    // (walking on: the mouse turns the head again, where the browser lets it)
    if (this.view?.walker && !this.small()) this.view.lockMouse?.();
  }

  // It stays beside what it's about while the camera moves.
  follow() {
    cancelAnimationFrame(this.raf);
    const step = () => {
      if (!this.on) return;
      if (!this.view) {
        this.close();
        return;
      }
      this.place();
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  place() {
    const { el } = this;
    if (el.classList.contains('low')) {
      if (el.style.transform) el.style.transform = '';
      return;
    }
    const at = this.view?.screenOf(this.on);
    if (!at) return;
    const { left, right, top, bottom } = this.view.insets;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const x0 = left + 10;
    const x1 = innerWidth - right - w - 10;
    const y0 = top + 6;
    const y1 = Math.max(y0, innerHeight - bottom - h - 10);
    // beside it, on the side with more room
    const free = innerWidth - right - at.x > at.x - left;
    const x = Math.max(x0, Math.min(x1, free ? at.x + 34 : at.x - w - 34));
    const y = Math.max(y0, Math.min(y1, at.y - 26));
    const to = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    if (el.style.transform !== to) el.style.transform = to;
  }

  // ---------- what's on it ----------

  // Whom the thing's task is for ('' when it isn't about tasks).
  askOf(thing) {
    const act = THINGS[thing.key].acts.find((a) => a.startsWith('ask:'));
    if (!act) return '';
    const id = act.slice(4);
    return id === 'own' ? this.ownerOf(thing)?.id || '' : this.agent(id) ? id : this.agents()[0]?.id || '';
  }

  can(place) {
    const need = PLACES[place]?.needs;
    return Boolean(PLACES[place]) && (!need || this.features()[need]);
  }

  head(sign, title, note, extra = '') {
    return `<header class="wc-head">${sign}<div class="wc-title"><b>${this.esc(title)}</b><small data-wc-note>${this.esc(note)}</small></div>${extra}<button type="button" class="ghost icon wc-x" data-wc="close" aria-label="${this.esc(this.t('settings.close'))}">✕</button></header>`;
  }

  button(act, label, { sign = '', primary = false, title = '', off = false } = {}) {
    return `<button type="button" data-wc="${this.esc(act)}"${primary ? ' class="primary"' : ''}${off ? ' disabled' : ''}${title ? ` title="${this.esc(title)}"` : ''}>${sign ? `<span aria-hidden="true">${sign}</span> ` : ''}${this.esc(label)}</button>`;
  }

  // The task box: what to do, and who does it (the thing's own agent first).
  taskForm(ask, { choose = true, team = false } = {}) {
    const { t, esc } = this;
    const list = choose
      ? `<div class="wc-who" role="radiogroup" aria-label="${esc(t('team.who'))}">${team && this.features().team ? `<label class="wc-face" title="${esc(t('team.whole'))}"><input type="radio" name="who" value="team"${this.who === 'team' ? ' checked' : ''} /><span class="wc-all" aria-hidden="true">👥</span></label>` : ''}${this.agents().map((a) => `<label class="wc-face" title="${esc(`${a.name} · ${t(`roles.${a.role}`)}`)}"><input type="radio" name="who" value="${esc(a.id)}"${a.id === this.who ? ' checked' : ''} /><img src="${this.portrait(a)}" alt="${esc(a.name)}" /></label>`).join('')}</div>`
      : '';
    return `<form class="wc-task"><textarea name="prompt" rows="2" required aria-label="${esc(ask)}" placeholder="${esc(ask)}"></textarea>${list}
      <div class="wc-send"><small data-wc-who>${esc(this.whoText())}</small><button type="submit" class="primary">${esc(t('w3.give'))}</button></div></form>`;
  }

  whoText() {
    return this.who === 'team' ? this.t('team.whole') : this.agent(this.who)?.name || '';
  }

  draw() {
    const { on } = this;
    if (!on) return;
    if (this.mode === 'who') this.el.innerHTML = this.whoCard();
    else if (this.mode === 'where') this.el.innerHTML = this.whereCard();
    else this.el.innerHTML = on.thing ? this.thingCard(on.thing) : this.personCard(on.person);
    this.el.setAttribute('aria-label', on.thing ? this.nameOf(on.thing) : on.person.r.data.name);
  }

  thingCard(thing) {
    const { t } = this;
    const owner = this.ownerOf(thing);
    const spec = THINGS[thing.key];
    const buttons = [];
    let form = '';
    for (const act of spec.acts) {
      const [what, arg] = act.split(':');
      if (what === 'ask') {
        if (this.who) form = this.taskForm(t(`w3.ask.${thing.key}`, { name: this.agent(this.who)?.name || '' }));
      } else if (what === 'team') {
        if (!form) {
          if (this.features().team) this.who = 'team';
          else this.who ||= this.agents()[0]?.id || '';
          form = this.taskForm(t('w3.askTeam'), { team: true });
        }
      } else if (what === 'open') {
        if (this.can(arg)) buttons.push(this.button(act, t(`w3.open.${arg}`), { sign: '↗' }));
      } else if (what === 'agent') {
        if (owner) buttons.push(this.button(act, t(`agent.${arg}`), { sign: '↗' }));
      } else if (what === 'look') buttons.push(this.button(act, t('wardrobe.desk'), { sign: '👁️' }));
      else if (what === 'switch') buttons.push(this.button(act, t(this.view.isOn(thing) ? 'w3.off' : 'w3.on'), { sign: arg === 'fire' ? '🔥' : '💡', primary: true }));
      else if (what === 'go') buttons.push(this.button(act, t('w3.sendHere'), { sign: '🚶' }));
      else if (what === 'gather') buttons.push(this.button(act, t(act.split(':')[2] ? 'w3.invite' : 'w3.gather'), { sign: '👥' }));
      else if (what === 'do') {
        if (arg === 'rest' && !(owner && this.features().rest)) continue;
        if (arg === 'wardrobe' && !owner) continue;
        const asking = arg === 'answer' ? this.asking()[0] : null;
        if (arg === 'answer' && !asking) continue;
        const label = arg === 'rest' ? t(owner.brain?.paused ? 'w3.wake' : 'w3.rest') : arg === 'answer' ? t('w3.do.answer', { name: this.agent(asking.agentId)?.name || '' }) : t(`w3.do.${arg}`);
        buttons.push(this.button(act, label, { sign: DO_ICON[arg], primary: !form }));
      }
    }
    const waits = thing.key === 'board' ? this.asking().length : 0;
    const fresh = thing.key === 'parcels' ? this.unread() : 0;
    const note = waits ? t('w3.waiting', { n: waits }) : fresh ? t('w3.unread', { n: fresh }) : t(`w3.d.${thing.key}`, { name: owner?.name || '' });
    return `${this.head(`<span class="wc-icon" aria-hidden="true">${spec.icon}</span>`, this.nameOf(thing), note)}${form}<div class="wc-acts">${buttons.join('')}</div>`;
  }

  personCard(p) {
    const { t, esc } = this;
    const a = this.agent(p.r.id) || p.r.data;
    const free = this.game.isFree(a.id);
    const task = this.asking().find((x) => x.agentId === a.id);
    const away = free ? '' : t(a.brain?.paused ? 'w3.resting' : 'w3.busy', { name: a.name });
    const question = task
      ? `<div class="wc-question"><b>❗ ${esc(t('ask.title', { name: a.name }))}</b><p>${esc(task.question.text)}</p>
        ${task.question.options?.length ? `<div class="wc-acts">${task.question.options.slice(0, 5).map((o) => `<button type="button" data-wc="answer" data-text="${esc(o)}">${esc(o)}</button>`).join('')}</div>` : ''}
        <form class="wc-answer"><input name="answer" autocomplete="off" aria-label="${esc(t('ask.placeholder'))}" placeholder="${esc(t('ask.placeholder'))}" /><button type="submit" class="primary">${esc(t('ask.answer'))}</button></form></div>`
      : '';
    return `${this.head(`<img class="wc-photo" src="${this.portrait(a)}" alt="" style="--hue:${esc(a.color)}" />`, a.name, this.statusOf(a))}
      ${question}
      ${task ? '' : this.taskForm(t('agent.giveTask', { name: a.name }), { choose: false })}
      <div class="wc-acts">
        ${this.view?.walker ? this.button('call', t('w3.call'), { sign: '📣', off: !free, title: away }) : ''}
        ${this.button('where', t('w3.send'), { sign: '🚶', off: !free, title: away })}
        ${this.button('coffee', t('w3.break'), { sign: '☕', off: !free, title: away })}
        ${this.features().rest ? this.button('rest', t(a.brain?.paused ? 'w3.wake' : 'w3.rest'), { sign: a.brain?.paused ? '☀️' : '💤' }) : ''}
        ${this.view?.walker ? '' : this.button('follow', t(this.game.followId === a.id ? 'w3.unfollow' : 'w3.follow'), { sign: '🎯' })}
        ${this.button('wardrobe', t('wardrobe.edit'), { sign: '🧥' })}
        ${this.button('page', t('w3.page'), { sign: '↗' })}
      </div>`;
  }

  // Whom to send to a thing: the free ones, the nearest first.
  whoCard() {
    const { t, esc, on } = this;
    const at = on.thing.item;
    const list = this.agents().map((a) => ({ a, r: this.game.residents.get(a.id), free: this.game.isFree(a.id) })).filter((x) => x.r)
      .sort((x, y) => y.free - x.free || Math.hypot(x.r.x - at.x, x.r.y - at.y) - Math.hypot(y.r.x - at.x, y.r.y - at.y));
    return `${this.head(`<span class="wc-icon" aria-hidden="true">🚶</span>`, t('w3.who'), this.nameOf(on.thing))}
      <div class="wc-list">${list.map(({ a, free }) => `<button type="button" data-wc="pick" data-id="${esc(a.id)}"${free ? '' : ' disabled'}><img src="${this.portrait(a)}" alt="" /><span>${esc(a.name)}</span><small>${esc(free ? t(`roles.${a.role}`) : this.statusOf(a))}</small></button>`).join('')}</div>
      <div class="wc-acts">${this.button('back', t('w3.back'), { sign: '←' })}</div>`;
  }

  // Where to send someone: a room, their desk, or a place one points at.
  whereCard() {
    const { t, on } = this;
    const { r } = on.person;
    return `${this.head(`<span class="wc-icon" aria-hidden="true">🚶</span>`, t('w3.where', { name: r.data.name }), '')}
      <div class="wc-acts">
        ${this.view?.walker ? '' : this.button('aim', t('w3.aim'), { sign: '📍', primary: true })}
        ${ROOMS.filter(([tag]) => this.game.freeSpots(tag).length).map(([tag, room]) => this.button(`to:${tag}`, t(`rooms3d.${room}`), { sign: ROOM_ICON[room] })).join('')}
        ${this.button('to:desk', t('w3.desk'), { sign: '🖥️' })}
        ${this.button('back', t('w3.back'), { sign: '←' })}
      </div>`;
  }

  // Someone's state, or what they're doing now, changed: only that line (what's being written stays).
  refresh() {
    if (!this.on?.person || this.mode) return;
    const a = this.agent(this.on.person.r.id);
    const note = this.el.querySelector('[data-wc-note]');
    if (!a || !note) return;
    // (a question came, or was answered: another card)
    if (Boolean(this.asking().find((x) => x.agentId === a.id)) !== Boolean(this.el.querySelector('.wc-question')) && !this.el.querySelector('textarea')?.value) {
      this.draw();
      return;
    }
    const text = this.statusOf(a);
    if (note.textContent !== text) note.textContent = text;
  }

  // ---------- doing it ----------

  async submit(form) {
    const { t, on } = this;
    if (!on) return;
    if (form.matches('.wc-answer')) {
      const task = this.asking().find((x) => x.agentId === on.person?.r.id);
      if (task && form.answer.value.trim()) {
        await this.answer(task.id, form.answer.value.trim());
        this.close();
      }
      return;
    }
    const text = form.prompt.value.trim();
    if (!text) return;
    const who = form.who ? form.who.value : this.who;
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    // (a thing puts the task its own way: the telescope asks for research, the easel for a design)
    const key = on.thing && THINGS[on.thing.key].acts.some((a) => a.startsWith('ask:')) ? on.thing.key : '';
    const prompt = key && key !== 'desk' ? t(`w3.put.${key}`, { text }) : text;
    const ok = who === 'team' ? await this.assignTeam(prompt) : await this.assign(who, prompt);
    button.disabled = false;
    if (!ok) return;
    if (who !== 'team') {
      this.game.say(who, this.line('w3.lines.yes'));
    } else if (on.thing?.key === 'meeting') this.game.gather('war', 7, 14);
    this.close();
  }

  // One of a few lines (a text of the interface: "…|…|…").
  line(key) {
    const list = this.t(key).split('|');
    return list[Math.floor(Math.random() * list.length)].trim();
  }

  click(e) {
    const face = e.target.closest('.wc-face input');
    if (face) {
      this.who = face.value;
      const { thing } = this.on;
      const box = this.el.querySelector('textarea');
      const label = this.who === 'team' ? this.t('w3.askTeam') : thing && THINGS[thing.key].acts.some((a) => a.startsWith('ask:')) ? this.t(`w3.ask.${thing.key}`, { name: this.agent(this.who)?.name || '' }) : this.t('agent.giveTask', { name: this.agent(this.who)?.name || '' });
      box.placeholder = label;
      this.el.querySelector('[data-wc-who]').textContent = this.whoText();
      return;
    }
    const b = e.target.closest('[data-wc]');
    if (!b || !this.on) return;
    this.act(b.dataset.wc, b);
  }

  act(act, button) {
    const { on, game, t } = this;
    const [what, arg, most] = act.split(':');
    const thing = on.thing;
    const id = on.person?.r.id;
    if (what === 'close') return this.close();
    if (what === 'back') {
      this.mode = '';
      return this.draw();
    }
    // things
    if (what === 'open') {
      this.close();
      return this.open(arg);
    }
    if (what === 'agent') {
      const owner = this.ownerOf(thing);
      this.close();
      return this.openAgent(owner.id, arg);
    }
    if (what === 'look') {
      this.close();
      if (this.view.walker) this.view.stopWalk();
      return this.view.deskView(thing.office);
    }
    if (what === 'switch') {
      this.play('click');
      const now = this.view.switchThing(thing);
      button.innerHTML = `<span aria-hidden="true">${arg === 'fire' ? '🔥' : '💡'}</span> ${this.esc(t(now ? 'w3.off' : 'w3.on'))}`;
      return undefined;
    }
    if (what === 'go') {
      this.mode = 'who';
      this.goTag = arg;
      return this.draw();
    }
    if (what === 'pick') {
      const c = thing.box;
      const spot = game.freeSpots(this.goTag, (c.min.x + c.max.x) / 2, (c.min.z + c.max.z) / 2)[0];
      const sent = spot && game.send(button.dataset.id, spot, 90);
      this.toast(t(sent ? 'w3.sent' : 'w3.noSeat', { name: this.agent(button.dataset.id)?.name || '' }));
      if (sent) game.say(button.dataset.id, this.line('w3.lines.go'));
      return this.close();
    }
    if (what === 'gather') {
      const came = game.gather(arg, Number(most) || 99);
      this.toast(came.length ? t('w3.coming', { n: came.length }) : t('w3.nobody'));
      if (came.length) game.say(came[0], this.line('w3.lines.go'));
      return this.close();
    }
    if (what === 'do') return this.doIt(arg, thing, button);
    // people
    if (what === 'answer') {
      const task = this.asking().find((x) => x.agentId === id);
      if (task) this.answer(task.id, button.dataset.text);
      return this.close();
    }
    if (what === 'call') {
      const w = this.view.walker;
      const to = this.view.beside(w.x + Math.sin(w.yaw) * 1.25, w.z + Math.cos(w.yaw) * 1.25);
      if (to && game.send(id, { ...to, turn: Math.atan2(w.x - to.x, w.z - to.y) }, 45)) game.say(id, this.line('w3.lines.go'));
      return this.close();
    }
    if (what === 'where') {
      this.mode = 'where';
      return this.draw();
    }
    if (what === 'to') {
      const r = game.residents.get(id);
      const spot = arg === 'desk' ? r.desk : game.freeSpots(arg, r.x, r.y)[0];
      const sent = spot && game.send(id, spot, 90);
      this.toast(t(sent ? 'w3.sent' : 'w3.noSeat', { name: r.data.name }));
      if (sent) game.say(id, this.line('w3.lines.go'));
      return this.close();
    }
    if (what === 'aim') {
      const { name } = on.person.r.data;
      this.close();
      this.toast(t('w3.aiming', { name }));
      return this.view.aim((place) => {
        if (!place) return;
        const sent = game.send(id, place.spot || { x: place.x, y: place.y, turn: place.turn }, 90);
        if (sent) game.say(id, this.line('w3.lines.go'));
        else this.toast(t('w3.noSeat', { name }));
      });
    }
    if (what === 'coffee') {
      const r = game.residents.get(id);
      const spot = game.freeSpots('ale', r.x, r.y)[0] || game.freeSpots('eat', r.x, r.y)[0];
      const sent = spot && game.send(id, spot, 60);
      this.toast(t(sent ? 'w3.sent' : 'w3.noSeat', { name: r.data.name }));
      if (sent) game.say(id, this.line('w3.lines.coffee'));
      return this.close();
    }
    if (what === 'follow') {
      this.follows(id);
      return this.close();
    }
    if (what === 'rest') {
      this.rest(id);
      return this.close();
    }
    if (what === 'wardrobe') {
      this.close();
      return this.wardrobe(id);
    }
    if (what === 'page') {
      this.close();
      return this.openAgent(id, 'tasks');
    }
    return undefined;
  }

  // do:<what> on a thing.
  doIt(what, thing, button) {
    const { t, game } = this;
    const owner = this.ownerOf(thing);
    if (what === 'rest') {
      this.rest(owner.id);
      return this.close();
    }
    if (what === 'wardrobe') {
      this.close();
      return this.wardrobe(owner.id);
    }
    if (what === 'answer') {
      const task = this.asking()[0];
      this.close();
      return task && this.openTask(task.id);
    }
    if (what === 'clear') return this.clear(button).then((done) => done && this.close());
    this.view.playThing(thing, what);
    this.play(what === 'water' ? 'water' : 'click');
    if (what === 'coffee') {
      // whoever's free and nearest comes for a cup
      const came = game.gather('ale', 1, 50);
      if (came.length) game.say(came[0], this.line('w3.lines.coffee'));
      this.toast(came.length ? t('w3.sent', { name: this.agent(came[0])?.name || '' }) : t('w3.brewing'));
      return this.close();
    }
    if (what === 'wave') return this.close();
    return undefined;
  }
}

// ---------- on the screen while one walks about ----------

export class WalkHud {
  constructor({ el, game, t, esc, nameOf, small }) {
    Object.assign(this, { el, game, t, esc, nameOf, small });
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-walk-out]')) this.game.view3d?.stopWalk();
      if (e.target.closest('[data-walk-use]')) this.game.view3d?.useAhead();
    });
    // the thumb pad
    const pad = el.querySelector('.wk-pad');
    const knob = pad.querySelector('i');
    let id = null;
    const move = (e) => {
      const r = pad.getBoundingClientRect();
      let x = (e.clientX - r.left - r.width / 2) / (r.width / 2);
      let y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
      const len = Math.hypot(x, y);
      if (len > 1) {
        x /= len;
        y /= len;
      }
      knob.style.transform = `translate(${x * 34}px, ${y * 34}px)`;
      this.game.view3d?.walkStick(x, -y);
    };
    const up = () => {
      id = null;
      knob.style.transform = '';
      this.game.view3d?.walkStick(0, 0);
    };
    pad.addEventListener('pointerdown', (e) => {
      id = e.pointerId;
      pad.setPointerCapture(id);
      move(e);
    });
    pad.addEventListener('pointermove', (e) => e.pointerId === id && move(e));
    pad.addEventListener('pointerup', up);
    pad.addEventListener('pointercancel', up);
  }

  start() {
    this.el.hidden = false;
    this.shown = '';
    const touch = matchMedia('(pointer: coarse)').matches;
    this.el.classList.toggle('touch', touch);
    this.el.querySelector('.wk-keys').textContent = this.t(touch ? 'w3.walk.touch' : 'w3.walk.keys');
    this.el.querySelector('[data-walk-out]').textContent = this.t('w3.walk.out');
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 90);
    clearTimeout(this.help);
    this.el.classList.remove('known');
    this.help = setTimeout(() => this.el.classList.add('known'), 14000);
  }

  stop() {
    clearInterval(this.timer);
    clearTimeout(this.help);
    this.el.hidden = true;
  }

  // What's ahead, and what E does with it.
  tick() {
    const view = this.game.view3d;
    if (!view?.walker) return;
    const on = view.held ? null : view.ahead;
    const what = on?.thing ? this.nameOf(on.thing) : on?.person ? on.person.r.data.name : '';
    const key = `${what}|${this.el.classList.contains('touch')}`;
    if (key === this.shown) return;
    this.shown = key;
    const hint = this.el.querySelector('.wk-hint');
    hint.hidden = !what;
    hint.innerHTML = what ? `<kbd>${this.esc(this.el.classList.contains('touch') ? '👆' : 'E')}</kbd> ${this.esc(what)}` : '';
    this.el.classList.toggle('on', Boolean(what));
  }

  // The room one has just walked into.
  room(name) {
    const el = this.el.querySelector('.wk-room');
    if (!name) return;
    el.textContent = name;
    el.classList.remove('show');
    void el.offsetWidth; // (the fade starts over)
    el.classList.add('show');
  }
}
