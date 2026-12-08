// 畫面：三頁，照使用順序。① 設定（加工台和目標、上線時間）② 材料（庫存、佇列）③ 結果（要排什麼、幾點回來）。輸入存在本機。
(function () {
  'use strict';

  const D = window.CP_DATA, E = window.CPEngine, shared = D.shared;
  const { MIN, DAY } = E;
  const KEY = 'craftplanner.v2', OLD_KEY = 'craftplanner.v1';
  const FIXED_DAYS = 28;           // 「做幾個」最多往後排幾天
  const DEFAULT_AMOUNT = 30;
  const WD = ['日', '一', '二', '三', '四', '五', '六'];
  const $ = id => document.getElementById(id);
  const pad = n => String(n).padStart(2, '0');
  const fmtTime = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const fmtDay = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`; };
  const fmt = t => fmtDay(t) + ' ' + fmtTime(t);
  const dayKey = t => { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
  const num = n => n.toLocaleString('zh-TW');
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  function fmtDur(ms) {
    if (ms < MIN) return Math.round(ms / 1000) + ' 秒';
    const m = Math.round(ms / MIN), h = Math.floor(m / 60), r = m % 60;
    if (!h) return r + ' 分';
    return r ? `${h} 小時 ${r} 分` : `${h} 小時`;
  }
  // 跟「現在」同一天只寫時間，隔天寫「明天」，再遠寫星期幾
  function when(t, now) {
    if (dayKey(t) === dayKey(now)) return fmtTime(t);
    if (dayKey(t) === dayKey(now + DAY)) return '明天 ' + fmtTime(t);
    return `週${WD[new Date(t).getDay()]} ${fmtTime(t)}`;
  }
  const toLocalInput = t => {
    const d = new Date(t);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const uniq = arr => Array.from(new Set(arr));

  // ---------- 遊戲圖示（icons/ 裡從遊戲取出的；沒有圖示時顯示名字的第一個字）----------
  const RAR = shared.rarity || {};
  const rarOf = n => RAR[n] || '';
  // 沒有圖示時：有備用圖（data-fb）先換備用圖，再沒有就顯示名字的第一個字
  const img = (src, alt, fb) => `<img src="${src}" alt="${esc(alt || '')}"${fb ? ` data-fb="${fb}"` : ''} onerror="if(this.dataset.fb){this.src=this.dataset.fb;this.removeAttribute('data-fb')}else this.replaceWith(Object.assign(document.createElement('span'),{className:'ph',textContent:this.alt.slice(0,1)}))">`;
  const iconSrc = n => 'icons/' + encodeURIComponent(n) + '.png';
  // 物品格：右下角數量（可省略），稀有度發光
  const tile = (n, count, cls, fb) => `<span class="tile ${rarOf(n)} ${cls || ''}" title="${esc(n)}">${img(iconSrc(n), n, fb)}` +
    (count != null ? `<span class="n">${count}</span>` : '') + '</span>';
  const nm = n => `<span class="nm ${rarOf(n)}">${esc(n)}</span>`;
  // 名字前面加小圖示（表格、清單用）
  const named = n => tile(n, null, 'xs') + nm(n);
  const FAC_IMG = { wood: 'wood', metal: 'metal', leather: 'leather', cloth: 'cloth', potion: 'potion', food: 'food' };
  const FAC_W = { wood: 'wooden', metal: 'metal', leather: 'leather', cloth: 'fabric', potion: 'chemical', food: 'ingredient' };
  const facImg = F => `<span class="facimg">${img('icons/ui/fac_' + FAC_IMG[F.id] + '.png', F.short)}</span>`;
  const facW = F => img('icons/ui/w_' + FAC_W[F.id] + '.png', '');
  const flat = arrs => [].concat.apply([], arrs);
  // 還沒資料時，畫面正中間的引導卡：設備圖、一句說明、一顆按鈕
  const guide = (title, text, go, label) => `<div class="guide"><div class="gimgs">${FAC.map(facImg).join('')}</div>` +
    `<h2>${title}</h2><p>${text}</p><button type="button" class="btn" data-go="${go}">${label}</button></div>`;
  // 整頁只剩引導卡：不分左右兩欄，卡片置中
  const setEmpty = (view, on) => { document.querySelector(`#v-${view} .cols`).classList.toggle('empty', on); };

  // ---------- 加工台 ----------
  const FAC = D.facilities.map(f => {
    const items = E.facilityItems(f);
    const F = { id: f.id, name: f.name, short: f.name.replace('加工設備', ''), data: f, items, byName: {} };
    items.forEach(it => { F.byName[it.name] = it; });
    if (!f.chains) {
      // 藥品、食材不選目標時：所有配方的材料
      const made = items.map(r => r.name), used = uniq(flat(items.map(r => Object.keys(r.inputs))));
      F.lookRaws = used.filter(k => !made.includes(k));
      F.lookInters = made.filter(n => used.includes(n));
    }
    return F;
  });
  const facById = id => FAC.find(F => F.id === id);
  const enabledFacs = () => FAC.filter(F => state.enabled.includes(F.id));
  const isLow = it => it.time <= shared.attendSeconds;

  // 每台的目標選項：升階鏈由高到低；布料多一個「兩種輪流」；藥品、食材多一個「只看最多能做多少」
  function targetOptions(F) {
    const opts = [];
    if (F.data.chains) {
      if (F.data.chains.length > 1) opts.push([F.data.chains.map(c => c.final).join('|'), F.data.chains.map(c => c.final.replace('最高級', '')).join('＋') + '輪流（最高級）']);
      F.data.chains.forEach(c => c.items.slice().reverse().forEach(it => opts.push([it.name, it.name])));
      (F.data.extras || []).forEach(it => opts.push([it.name, it.name]));
    } else {
      opts.push(['', '只看最多能做多少']);
      F.items.forEach(it => opts.push([it.name, it.name]));
    }
    return opts;
  }

  // ---------- 上線時段（畫在時間條上）----------
  const SLOT_MIN = shared.scheduleSlotMinutes || 30;
  const DAY_START = (shared.scheduleStartHour || 0) * 60;
  const SLOT_COUNT = Math.round(1440 / SLOT_MIN);
  const PAINTERS = [['weekday', '平日'], ['weekend', '假日']];
  const emptySlots = () => ({ weekday: new Array(SLOT_COUNT).fill(0), weekend: new Array(SLOT_COUNT).fill(0) });
  function slotsToRanges(cells) {
    const out = [];
    let i = 0;
    while (i < cells.length) {
      if (!cells[i]) { i++; continue; }
      let j = i;
      while (j + 1 < cells.length && cells[j + 1]) j++;
      out.push([DAY_START + i * SLOT_MIN, DAY_START + (j + 1) * SLOT_MIN]);
      i = j + 1;
    }
    return out;
  }
  function fmtMin(m, isEnd) {
    if (isEnd && m === 1440) return '24:00';
    const x = m % 1440;
    return (m >= 1440 ? '隔天 ' : '') + pad(Math.floor(x / 60)) + ':' + pad(x % 60);
  }
  const rangesText = ranges => ranges.map(([s, e]) => `${fmtMin(s)}–${fmtMin(e, true)}`).join('、');
  const scheduleRanges = () => ({ weekday: slotsToRanges(state.slots.weekday), weekend: slotsToRanges(state.slots.weekend) });
  const hasSchedule = () => state.slots.weekday.some(Boolean) || state.slots.weekend.some(Boolean);

  // ---------- 狀態 ----------
  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
  }
  // v6 只有木材（v1）：搬過來，舊的那份留著不動，退回舊版也還在
  // 名字抄錯過的：銀合鋼錠→銀合金錠、長苧稈→長莖稈，存過的資料一起改名
  const RENAME = { '銀合鋼錠': '銀合金錠', '長苧稈': '長莖稈' };
  function renameSaved(s) {
    const fix = n => RENAME[n] || n;
    const fixKeys = o => { if (o) Object.keys(o).forEach(k => { if (RENAME[k]) { o[RENAME[k]] = (o[RENAME[k]] || 0) + o[k]; delete o[k]; } }); };
    fixKeys(s.inv);
    if (s.finals) Object.keys(s.finals).forEach(k => { if (RENAME[k]) { s.finals[RENAME[k]] = s.finals[k]; delete s.finals[k]; } });
    if (s.queues) Object.keys(s.queues).forEach(id => (s.queues[id] || []).forEach(q => { q.item = fix(q.item); }));
    if (s.goals) Object.keys(s.goals).forEach(id => { const g = s.goals[id]; if (g && g.targets) g.targets = g.targets.map(fix); });
    return s;
  }
  function loadSaved() {
    const v2 = read(KEY);
    if (v2) return renameSaved(v2);
    const v1 = read(OLD_KEY);
    if (!v1) return {};
    return {
      enabled: ['wood'], inv: v1.inv, queues: { wood: v1.queue || [] },
      finals: v1.finals && v1.finals.count ? { '最高級木材': v1.finals } : {},
      slots: v1.slots, bag: v1.bag, period: v1.period, autoNow: v1.autoNow, customNow: v1.customNow
    };
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* 無法存也照常運作 */ }
  }
  const saved = loadSaved();
  const state = {
    enabled: (saved.enabled || []).filter(id => facById(id)),
    inv: saved.inv || {},
    queues: saved.queues || {},
    finals: saved.finals || {},          // 越多越好：{ 成品名稱: { periodStart, count } }
    goals: saved.goals || {},            // { 加工台: { targets, mode: 'max' | 'fixed', amount, made, since } }
    slots: saved.slots || emptySlots(),
    bag: saved.bag || { now: null, cap: null },
    period: saved.period || 'auto',
    autoNow: saved.autoNow !== false,
    customNow: saved.customNow || null,
    lrFac: saved.lrFac || null,
    splits: saved.splits || {},          // v9–v11 的布料選擇，只拿來決定第一次的目標
    craft: saved.craft || null,           // 製作頁：{ cat, group, sub, q, list: { 配方名稱: 次數 } }
    member: saved.member !== false       // 有沒有會員：遊戲畫面上的時間是會員時間，沒有會員就乘 2
  };
  E.applyMember(D, state.member);

  function normGoal(F, g) {
    if (!g) {
      let targets = F.data.chains ? F.data.chains.map(c => c.final) : [];
      const sp = state.splits[F.id];
      if (F.data.chains && F.data.chains.length > 1 && (sp === '0' || sp === '1')) targets = [F.data.chains[+sp].final];
      g = { targets, mode: 'max', amount: DEFAULT_AMOUNT, made: 0, since: Date.now() };
    }
    g.targets = (g.targets || []).filter(n => F.byName[n]);
    if (F.data.chains && !g.targets.length) g.targets = F.data.chains.map(c => c.final);
    if (g.mode !== 'fixed' || g.targets.length !== 1) g.mode = 'max';
    g.amount = Math.max(1, parseInt(g.amount, 10) || DEFAULT_AMOUNT);
    g.made = Math.max(0, g.made || 0);
    g.since = g.since || Date.now();
    return g;
  }
  FAC.forEach(F => {
    if (!state.queues[F.id]) state.queues[F.id] = [];
    state.goals[F.id] = normGoal(F, state.goals[F.id]);
  });

  // 每台加工台現在的設定：目標、要算的鏈、會用到的材料
  const ctxCache = {};
  function ctxOf(F) {
    const g = state.goals[F.id];
    if (!g.targets.length) return { F, g, look: true, raws: F.lookRaws, inters: F.lookInters };
    const key = g.targets.join('|');
    if (!ctxCache[F.id] || ctxCache[F.id].key !== key) {
      const cfg = E.targetConfig(D, F.id, g.targets);
      ctxCache[F.id] = { key, cfg, M: E.model(cfg) };
    }
    const { cfg, M } = ctxCache[F.id];
    return { F, g, cfg, M, raws: M.raws, inters: M.items.filter(it => !M.finals.includes(it)).map(it => it.name) };
  }
  const planFacs = () => enabledFacs().filter(F => !ctxOf(F).look);

  const finalsOf = (name, ws) => { const f = state.finals[name]; return f && f.periodStart === ws ? f.count : 0; };
  function addFinal(name, ws, n) { state.finals[name] = { periodStart: ws, count: finalsOf(name, ws) + n }; }

  // 佇列中已經做完的，自動移進庫存，也算進目標
  function settleQueue(realNow) {
    const ws = E.weekStart(realNow, shared.reset);
    const moved = {};
    FAC.forEach(F => {
      const g = state.goals[F.id];
      state.queues[F.id] = state.queues[F.id].filter(q => {
        const it = F.byName[q.item];
        if (!it) return false;
        if (q.end > realNow) return true;
        state.inv[q.item] = (state.inv[q.item] || 0) + it.yield;
        if (g.targets.includes(it.name)) {
          if (g.mode === 'fixed' && q.end >= g.since) g.made += it.yield;
          if (g.mode === 'max' && q.end >= ws) addFinal(it.name, ws, it.yield);
        }
        moved[q.item] = (moved[q.item] || 0) + it.yield;
        return false;
      });
    });
    return moved;
  }

  const currentNow = () => (state.autoNow || !state.customNow) ? Math.floor(Date.now() / MIN) * MIN : state.customNow;

  function period(now) {
    const ws = E.weekStart(now, shared.reset), we = ws + 7 * DAY;
    let which = state.period;
    if (which === 'auto') which = (we - now < DAY) ? 'next' : 'this';
    return which === 'next' ? { which, start: we, end: we + 7 * DAY } : { which, start: ws, end: we };
  }

  // ---------- 分頁 ----------
  let tab = 'result';
  function showTab(name) {
    tab = name;
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
    ['result', 'mat', 'set', 'craft'].forEach(n => { $('v-' + n).hidden = n !== name; });
    // 回到結果時照最新的材料和設定重算
    if (name === 'result') compute();
    if (name === 'mat') renderMat();
    if (name === 'set') renderSet();
    if (name === 'craft') renderCraft();
    window.scrollTo(0, 0);
  }

  // ---------- 計算 ----------
  let lastRes = null;
  function compute() {
    const now = currentNow();
    const per = period(now);
    const inv = Object.assign({}, state.inv);
    const facs = enabledFacs();
    // 先把所有設備已經做好的收進庫存，再一台一台排（庫存是同一份）
    const live = {};
    facs.forEach(F => {
      live[F.id] = [];
      state.queues[F.id].forEach(q => {
        if (q.end <= now) inv[q.item] = (inv[q.item] || 0) + (F.byName[q.item] ? F.byName[q.item].yield : 0);
        else live[F.id].push(q);
      });
    });
    const results = [], looks = [];
    facs.forEach(F => {
      const c = ctxOf(F);
      if (c.look) { looks.push({ F, rows: E.recipeMax(F.data.recipes, inv) }); return; }
      const input = { now, inv, queue: live[F.id], schedule: scheduleRanges() };
      let goal = null;
      if (c.g.mode === 'fixed') {
        const t = c.M.finals[0];
        const mine = live[F.id].filter(q => q.item === t.name);
        const queuedUnits = mine.length * t.yield;
        const remaining = Math.max(0, c.g.amount - c.g.made - queuedUnits);
        Object.assign(input, { periodStart: now, periodEnd: now + FIXED_DAYS * DAY, fixed: [Math.ceil(remaining / t.yield)] });
        goal = { t, queuedUnits, lastQueued: Math.max(0, ...mine.map(q => q.end)) };
      } else {
        Object.assign(input, { periodStart: per.start, periodEnd: per.end });
      }
      const res = E.plan(c.cfg, input);
      res.F = F; res.c = c; res.goal = goal;
      res.groups = groupActions(F, res.M, res.best);
      res.round = currentRound(res);
      res.stayUntil = res.round.filter(g => g.low).reduce((m, g) => Math.max(m, g.lastT), 0);
      res.upcoming = res.groups.filter(g => g.t > now && !res.round.includes(g));
      res.first = res.best.actions.filter(a => a.t <= now);
      res.lackFirst = lacking(res.M, inputsOf(res.first), inv);
      results.push(res);
    });
    // 要待在線上到幾點：下一次要排的離現在這段結束不到 20 分鐘，就乾脆待著一起排
    let stay = Math.max(now, ...results.map(r => r.stayUntil));
    const ups = flat(results.map(r => r.upcoming)).sort((a, b) => a.t - b.t);
    for (const g of ups) {
      if (g.t > stay + 20 * MIN) break;
      stay = Math.max(stay, g.low ? g.lastT : g.t);
    }
    results.forEach(r => { r.shown = r.round.concat(r.upcoming.filter(g => g.t <= stay)); });
    const back = ups.find(g => g.t > stay) || null;
    lastRes = { now, per, inv, results, looks, stay, back };
    renderToday(lastRes);
  }

  const inputsOf = actions => {
    const u = {};
    actions.forEach(a => Object.keys(a.inputs).forEach(k => { u[k] = (u[k] || 0) + a.inputs[k]; }));
    return u;
  };
  const lacking = (M, use, inv) => M.raws.filter(r => (use[r] || 0) > (inv[r] || 0)).map(r => `${r} ${num((use[r] || 0) - (inv[r] || 0))}`);
  const depthOf = (M, name) => (M.byName[name] ? M.byName[name].depth : 99);
  const byDepth = (M, obj) => Object.keys(obj).sort((a, b) => depthOf(M, a) - depthOf(M, b));
  const countsShort = (M, counts) => byDepth(M, counts).map(k => `${k} ${counts[k]} 次`).join('、');

  function groupActions(F, M, sim) {
    const groups = [];
    sim.actions.forEach(a => {
      const low = isLow(F.byName[a.item]);
      const last = groups[groups.length - 1];
      let g = null;
      // 低階：人一直在線、每隔幾分鐘就排一次，才算同一段
      if (last && low && last.low && a.t <= last.lastT + 15 * MIN) g = last;
      else if (last && !low && !last.low && last.t === a.t) g = last;
      if (!g) {
        g = { F, M, t: a.t, lastT: a.t, low, counts: {}, use: {}, actions: [] };
        groups.push(g);
      }
      g.counts[a.item] = (g.counts[a.item] || 0) + 1;
      g.lastT = Math.max(g.lastT, a.t);
      g.actions.push(a);
      Object.keys(a.inputs).forEach(k => { g.use[k] = (g.use[k] || 0) + a.inputs[k]; });
    });
    return groups;
  }

  // 現在這一輪：現在要排的（含幾分鐘內就要接著排的低階），加上守著做低階期間順便要排的
  function currentRound(res) {
    const now = res.now;
    const startNow = res.groups.filter(g => g.t <= now || (g.low && g.t <= now + 15 * MIN));
    const lowEnd = startNow.filter(g => g.low).reduce((m, g) => Math.max(m, g.lastT), 0);
    return res.groups.filter(g => g.t <= now || g.t <= lowEnd);
  }

  // ---------- 結果 ----------
  function renderToday(R) {
    $('calcAt').textContent = state.autoNow ? '' : `試算時間：${fmt(R.now)}`;
    const facs = enabledFacs();
    const empty = !facs.length || (R.results.length && !hasSchedule());
    setEmpty('result', empty);
    $('hero').classList.toggle('hero', !empty);
    if (empty) {
      $('hero').innerHTML = !facs.length
        ? guide('先選加工台', '到「設定」打開你要用的加工設備、選好目標，這裡就會告訴你什麼時候回來、每台要排什麼。', 'set', '去設定')
        : guide('先畫上線時間', '到「設定」畫出你平常可以上線的時段，才算得出下次什麼時候要回來。', 'set', '去畫上線時間');
      ['todo', 'goals', 'f-gather', 'f-max', 'f-bag', 'f-plan'].forEach(id => { $(id).hidden = true; });
      return;
    }
    renderHero(R);
    renderTodo(R);
    renderGoals(R);
    renderGather(R);
    renderMaxFold(R);
    renderBagFold();
    renderPlanFold(R);
  }

  function renderHero(R) {
    const now = R.now;
    if (!R.results.length) {
      $('hero').innerHTML = '<div class="big word">最多能做多少</div><div class="sub">藥品、食材沒有選目標，看下面</div>';
      return;
    }
    const anyNow = R.results.some(r => r.shown.length);
    const { stay, back } = R;
    let top, big, sub;
    if (back) {
      top = anyNow ? (stay > now ? `現在排完，待在線上到 ${when(stay, now)}` : '現在排完就可以離開') : '現在不用排';
      big = when(back.t, now);
      sub = `${fmtDur(back.t - now)}後`;
    } else {
      top = anyNow ? (stay > now ? `現在排完，待在線上到 ${when(stay, now)}` : '現在排完') : '';
      big = anyNow ? '之後不用再排' : '都排好了';
      sub = '這段期間不用再回來';
    }
    $('hero').innerHTML = `<div class="lbl">${img('icons/ui/alarm.png', '')}${back ? '下次回來' : '排程'}</div>` +
      `<div class="big${back ? '' : ' word'}">${big}</div><div class="sub">${sub}</div>` + (top ? `<div class="muted" style="margin-top:4px">${top}</div>` : '');
  }

  // 守著排：從現在（或某個時間）開始，人在線上一批接一批排
  const isSprint = (g, now) => g.low && g.lastT > Math.max(g.t, now - 1);
  // 待辦：守著排的那段，期間順便要排的高階也併進同一行；其他同一個時間的併成一行
  function todoLines(groups, now) {
    const out = [];
    const add = (to, g) => { Object.keys(g.counts).forEach(k => { to.counts[k] = (to.counts[k] || 0) + g.counts[k]; }); };
    groups.forEach(g => {
      const last = out[out.length - 1];
      if (last && last.sprint && g.t <= last.lastT + 15 * MIN) {
        add(last, g);
        last.lastT = Math.max(last.lastT, g.lastT);
      } else if (isSprint(g, now)) {
        out.push({ sprint: true, t: g.t, lastT: g.lastT, M: g.M, counts: Object.assign({}, g.counts) });
      } else if (last && !last.sprint && last.t === g.t) {
        add(last, g);
      } else {
        out.push({ t: g.t, M: g.M, counts: Object.assign({}, g.counts) });
      }
    });
    return out.map(l => ({ chain: byDepth(l.M, l.counts).map(k => [k, l.counts[k]]),
      small: l.sprint ? `${l.t > now + 2 * MIN ? fmtTime(l.t) + ' 開始，' : ''}守著排到 ${fmtTime(l.lastT)}・${countsShort(l.M, l.counts)}`
        : `${l.t > now ? fmtTime(l.t) + ' 再排・' : ''}${countsShort(l.M, l.counts)}` }));
  }

  function renderTodo(R) {
    const now = R.now;
    const rows = [];
    R.results.forEach(res => {
      todoLines(res.shown, now).forEach((l, i) => {
        const warn = i === 0 && res.lackFirst.length ? `<div class="warnline">缺 ${res.lackFirst.join('、')}</div>` : '';
        const chain = l.chain.map(([k, n]) => tile(k, '×' + n, 'sm')).join('<span class="arr">›</span>');
        rows.push(`<li>${facImg(res.F)}<div class="what"><b>${res.F.short}加工</b><div class="chain">${chain}</div>` +
          (l.small ? `<small>${l.small}</small>` : '') + warn + '</div></li>');
      });
    });
    $('todo').hidden = !R.results.length;
    if (!rows.length) {
      $('todo').innerHTML = '<p class="muted" style="margin:0">現在沒有要排的</p>';
      return;
    }
    const ready = R.results.filter(res => res.first.length && !res.lackFirst.length);
    const blocked = R.results.filter(res => res.first.length && res.lackFirst.length);
    let html = `<ul class="todo">${rows.join('')}</ul>`;
    if (ready.length || blocked.length) {
      html += `<button type="button" class="btn" id="applyNow"${ready.length ? '' : ' disabled'}>遊戲裡排好了，幫我記下來</button>`;
      if (blocked.length) html += `<p class="muted" style="margin:6px 0 0;text-align:center">${blocked.map(r => r.F.short).join('、')}缺材料，採好再按</p>`;
    }
    $('todo').innerHTML = html;
    const btn = $('applyNow');
    if (btn) btn.onclick = applyNow;
  }

  function applyNow() {
    const R = lastRes;
    if (!R) return;
    const now = R.now;
    R.results.filter(res => res.first.length && !res.lackFirst.length).forEach(res => {
      const F = res.F;
      state.queues[F.id] = state.queues[F.id].filter(q => {
        if (q.end > now) return true;
        state.inv[q.item] = (state.inv[q.item] || 0) + (F.byName[q.item] ? F.byName[q.item].yield : 0);
        return false;
      });
      res.first.forEach(a => {
        Object.keys(a.inputs).forEach(k => { state.inv[k] = Math.max(0, (state.inv[k] || 0) - a.inputs[k]); });
        state.queues[F.id].push({ item: a.item, end: a.job.end });
      });
    });
    save();
    compute();
    window.scrollTo(0, 0);
  }

  // 目標進度：越多越好 → 這週最多幾個；做幾個 → 做了多少、幾點做完
  function renderGoals(R) {
    const { per, now } = R;
    const rows = [];
    R.results.forEach(res => {
      const M = res.M, best = res.best;
      if (res.goal) {
        const g = res.c.g, t = res.goal.t;
        const doneAt = Math.max(best.lastFinalEnd || 0, res.goal.lastQueued);
        let small;
        if (g.made >= g.amount) small = '完成了，可以到設定換目標';
        else if (!best.ok) small = `${FIXED_DAYS} 天內做不完，多畫一些上線時間`;
        else small = doneAt ? `預計 ${when(doneAt, now)} 做完` : '';
        if (res.goal.queuedUnits && g.made < g.amount) small += `・佇列裡還有 ${num(res.goal.queuedUnits)} 個`;
        rows.push(`<div class="goal">${tile(t.name)}<span class="gn">${nm(t.name)}</span><span class="n">${num(g.made)}<small> / ${num(g.amount)}</small></span>` +
          `<div class="meter"><i style="width:${Math.min(100, g.made / g.amount * 100).toFixed(1)}%"></i></div><small style="grid-column:2/-1">${small}</small></div>`);
        return;
      }
      const which = per.which === 'this' ? '這週' : '下週';
      M.finals.forEach((f, i) => {
        const done = per.which === 'this' ? finalsOf(f.name, per.start) : 0;
        const total = done + ((res.queuedBy[f.name] || 0) + best.Ns[i]) * f.yield;
        const ends = best.jobs.filter(j => !j.existing && j.item === f.name).map(j => j.end);
        const last = ends.length ? Math.max.apply(null, ends) : null;
        let small = `${which}最多`;
        if (last) small += `・最後一個 ${when(last, now)} 做好`;
        else if (!total && res.shortfall != null) small += `・時間不夠，還差 ${fmtDur(res.shortfall)}`;
        rows.push(`<div class="goal">${tile(f.name)}<span class="gn">${nm(f.name)}</span><span class="n">${num(total)}</span><small>${small}</small></div>`);
      });
    });
    $('goals').hidden = !rows.length;
    $('goals').innerHTML = rows.join('');
  }

  // 原料：每種要用多少、什麼時候前要有
  function rawRows(R, results) {
    const inv = R.inv;
    const raws = uniq(flat(results.map(res => res.M.raws)));
    return raws.map(r => {
      const ev = flat(results.map(res => res.best.rawUse.filter(u => u.raw === r))).sort((a, b) => a.t - b.t);
      const total = ev.reduce((s, u) => s + u.qty, 0);
      const have = inv[r] || 0;
      let cum = 0, deadline = null, needBy = 0;
      ev.forEach(u => {
        cum += u.qty;
        if (deadline === null && cum > have) deadline = u.t;
        if (deadline === u.t) needBy = cum - have;   // 同一個時間點要排的全部算進去
      });
      return { r, have, total, short: Math.max(0, total - have), deadline, needBy, hint: (shared.gatherHints || {})[r] || '' };
    }).sort((a, b) => (a.deadline || Infinity) - (b.deadline || Infinity));
  }

  function fold(id, right, html) {
    const el = $(id);
    el.hidden = html == null;
    if (html == null) return;
    el.querySelector('.right').textContent = right;
    el.querySelector('.in').innerHTML = html;
  }

  function renderGather(R) {
    if (!R.results.length) { fold('f-gather', '', null); return; }
    const rows = rawRows(R, R.results).filter(x => x.short > 0);
    const html = rows.length
      ? '<ul class="plain">' + rows.map(x => `<li>${tile(x.r, null, 'sm')}<span class="t">${nm(x.r)} <span class="amt">${num(x.short)}</span>` +
        `<small>${x.deadline <= R.now ? '現在就要' : when(x.deadline, R.now) + ' 前要'} ${num(x.needBy)}${x.hint ? '・' + x.hint : ''}</small></span></li>`).join('') + '</ul>'
      : '<p class="muted" style="margin:0">材料夠用</p>';
    fold('f-gather', rows.length ? `${rows.length} 樣` : '不用', html);
  }

  function renderMaxFold(R) {
    if (!R.looks.length) { fold('f-max', '', null); return; }
    const shortText = short => Object.keys(short).map(k => `${k} ${num(short[k])}`).join('、');
    let html = '', can = 0;
    R.looks.forEach(({ F, rows }) => {
      const ok = rows.filter(x => x.n > 0), no = rows.filter(x => !x.n);
      can += ok.length;
      html += `<h4>${F.short}</h4>`;
      html += ok.length
        ? '<div class="tablewrap"><table><thead><tr><th>物品</th><th class="num">最多</th><th class="num">要多久</th></tr></thead><tbody>' +
          ok.map(x => {
            const pre = F.items.map(r => r.name).filter(k => k !== x.name && x.crafts[k]).map(k => `${x.crafts[k]} 次${k}`);
            return `<tr><td>${named(x.name)}${pre.length ? `<small class="pre">先做 ${pre.join('、')}</small>` : ''}</td>` +
              `<td class="num"><b>${num(x.units)}</b></td><td class="num">${fmtDur(x.time)}</td></tr>`;
          }).join('') + '</tbody></table></div>'
        : '<p class="muted" style="margin:0 0 6px">現在的材料都做不了</p>';
      if (no.length) html += `<details><summary class="muted">其他 ${no.length} 樣缺什麼</summary><ul class="plain">` +
        no.map(x => `<li>${tile(x.name, null, 'sm')}<span class="t">${nm(x.name)}<small>缺 ${shortText(x.short)}</small></span></li>`).join('') + '</ul></details>';
    });
    html += '<p class="muted" style="margin:8px 0 0">每一樣都是材料全拿來做它的上限</p>';
    fold('f-max', `${can} 樣能做`, html);
    if (!R.results.length) $('f-max').open = true;
  }

  function groupLine(g) {
    return g.low && g.lastT > g.t ? `守著排 ${countsShort(g.M, g.counts)}（到 ${fmtTime(g.lastT)}）` : `排 ${countsShort(g.M, g.counts)}`;
  }

  // 完整排程：每天要排什麼、時間軸、數字
  function renderPlanFold(R) {
    if (!R.results.length) { fold('f-plan', '', null); return; }
    const multi = R.results.length > 1;
    const all = flat(R.results.map(r => r.groups)).sort((a, b) => a.t - b.t);
    const byDay = new Map();
    all.forEach(g => {
      const k = dayKey(g.t);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(g);
    });
    let html = '';
    byDay.forEach(list => {
      html += `<div class="day"><div class="dayhead">${fmtDay(list[0].t)}</div>`;
      list.forEach(g => {
        html += `<div class="line"><span class="t">${fmtTime(g.t)}</span><span>${multi ? `<b>${g.F.short}</b> ` : ''}${groupLine(g)}` +
          `<small>扣 ${Object.keys(g.use).map(k => `${k} ${g.use[k]}`).join('、')}</small></span></div>`;
      });
      html += '</div>';
    });
    if (!byDay.size) html = '<p class="muted">沒有要排的</p>';
    html += renderTimeline(R) + renderNumbers(R);
    fold('f-plan', all.length ? `排 ${all.length} 回` : '沒有', html);
  }

  function renderTimeline(R) {
    const t0 = R.now;
    const t1 = Math.max(R.per.end, ...R.results.map(r => Math.max(r.best.lastFinalEnd || 0, r.goal ? r.goal.lastQueued : 0)));
    const span = t1 - t0;
    const x = t => Math.max(0, Math.min(100, (t - t0) / span * 100));
    const box = (s, e, cls, title) => {
      const l = x(s), w = Math.max(x(e) - l, 0.08);
      return `<div class="${cls}" style="left:${l.toFixed(3)}%;width:${w.toFixed(3)}%" title="${esc(title)}"></div>`;
    };
    let wins = '', ticks = '';
    R.results[0].windows.forEach(w => { if (w.e > t0 && w.s < t1) wins += box(w.s, w.e, 'win', `可上線 ${fmt(w.s)} → ${fmt(w.e)}`); });
    const d = new Date(t0);
    d.setHours(0, 0, 0, 0);
    for (d.setDate(d.getDate() + 1); d.getTime() < t1; d.setDate(d.getDate() + 1)) {
      ticks += `<div class="tick" style="left:${x(d.getTime()).toFixed(3)}%"><span>週${WD[d.getDay()]}</span></div>`;
    }
    const marks = [R.per.start, R.per.end].filter(t => t > t0 && t <= t1)
      .map(t => `<div class="mark" style="left:${x(t).toFixed(3)}%" title="週一 06:00 重置"></div>`).join('');
    let html = '<h4>時間軸</h4>';
    R.results.forEach(res => {
      const M = res.M;
      let jobs = '';
      res.best.jobs.forEach(j => {
        if (j.end > t0) jobs += box(Math.max(j.start, t0), j.end, 'job c' + Math.min(4, depthOf(M, j.item)), `${j.item} ${fmt(j.start)} → ${fmt(j.end)}`);
      });
      res.best.gaps.forEach(g => { jobs += box(g.s, g.e, 'gap', `空轉 ${fmtDur(g.e - g.s)}`); });
      html += (R.results.length > 1 ? `<div class="muted">${res.F.short}</div>` : '') +
        `<div class="tl"><div class="tl-wins">${wins}</div><div class="tl-jobs">${jobs}</div>${ticks}${marks}</div>` +
        `<div class="legend">${M.items.map(it => `<span><i class="dot c${Math.min(4, it.depth)}"></i>${it.name}</span>`).join('')}` +
        '<span><i class="dot gapdot"></i>空轉</span></div>';
    });
    return html;
  }

  function renderNumbers(R) {
    let html = '<h4>數字</h4>';
    R.results.forEach(res => {
      const M = res.M, best = res.best;
      if (R.results.length > 1) html += `<div class="muted">${res.F.short}</div>`;
      const stats = [['預計空轉', fmtDur(best.idleMs)]];
      if (!res.goal) stats.push(['想再多做一次', res.shortfall != null ? `還差 ${fmtDur(res.shortfall)}` : '—']);
      html += `<dl class="stats">${stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
      html += '<div class="tablewrap"><table><thead><tr><th>物品</th><th class="num">次數</th><th class="num">每次</th></tr></thead><tbody>' +
        M.items.map(it => `<tr><td><i class="dot c${Math.min(4, it.depth)}"></i>${named(it.name)}</td><td class="num">${best.target[it.name] || 0}</td><td class="num">${fmtDur(it.dur)}</td></tr>`).join('') +
        '</tbody></table></div>';
      const raws = rawRows(R, [res]);
      if (raws.length) {
        html += '<div class="tablewrap"><table><thead><tr><th>原料</th><th class="num">現有</th><th class="num">要用</th><th class="num">還差</th></tr></thead><tbody>' +
          raws.map(x => `<tr><td>${named(x.r)}</td><td class="num">${num(x.have)}</td><td class="num">${num(x.total)}</td><td class="num${x.short ? ' short' : ''}">${x.short ? num(x.short) : '—'}</td></tr>`).join('') +
          '</tbody></table></div>';
      }
    });
    return html;
  }

  // ---------- 負重 ----------
  const weightOf = n => ((shared.weights || {})[n] != null ? shared.weights[n] : (shared.defaultWeight || 0));
  const fmtW = x => (Math.round(x * 100) / 100).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sumWeight = names => names.reduce((s, n) => s + (state.inv[n] || 0) * weightOf(n), 0);
  // 勾選的設備會用到的所有材料（同一種只算一次）
  const allMaterials = () => uniq(flat(enabledFacs().map(F => { const c = ctxOf(F); return c.raws.concat(c.inters); })));

  function updateInvWeight() {
    // 背包總負重（照遊戲填）＝ 上面列的材料 ＋ 其他東西（做好的成品、裝備、雜物）
    const w = sumWeight(allMaterials());
    const { now, cap } = state.bag;
    let html = `<dt>上面列的材料</dt><dd>${fmtW(w)}</dd>`;
    if (now == null) {
      html += '<dd class="bad" style="color:var(--muted);font-weight:400">填了背包總負重，就會算出其他東西和還能放多少</dd>';
    } else if (now < w - 0.005) {
      html += '<dd class="bad">上面列的材料比背包總負重還重，請確認數字</dd>';
    } else {
      html += `<dt>其他東西<small>做好的成品、裝備、雜物等</small></dt><dd>${fmtW(now - w)}</dd>`;
      html += cap ? `<div class="wtot"><dt>還能放</dt><dd>${fmtW(Math.max(0, cap - now))}</dd></div>`
        : '<dd class="bad" style="color:var(--muted);font-weight:400">到「設定」填負重上限，就會算出還能放多少</dd>';
    }
    $('invWeight').innerHTML = html;
    $('wCapShow').textContent = cap ? `/ ${Math.round(cap * 100) / 100}` : '';
    updateHeaderWeight();
  }

  // 頂部和材料頁的負重條：目前負重 / 上限
  function updateHeaderWeight() {
    const { now, cap } = state.bag;
    const el = $('hdrWeight');
    el.hidden = now == null && !cap;
    const w = x => String(Math.round(x * 100) / 100);
    el.querySelector('span').textContent = `${now != null ? w(now) : '—'}${cap ? ' / ' + w(cap) : ''}`;
    el.classList.toggle('over', !!(cap && now != null && now > cap));
    const bar = $('wBar');
    bar.hidden = !(cap && now != null);
    if (!bar.hidden) {
      const i = bar.querySelector('i');
      i.style.width = Math.min(100, now / cap * 100).toFixed(1) + '%';
      i.classList.toggle('over', now > cap);
    }
  }

  // 每週維持量＋背包怎麼帶：「越多越好」的設備長期平均；其他材料照樣佔空間
  function renderBagFold() {
    const maxFacs = planFacs().filter(F => state.goals[F.id].mode === 'max');
    if (!maxFacs.length) { fold('f-bag', '', null); return; }
    const perDay = {}, finals = [];
    maxFacs.forEach(F => {
      const c = ctxOf(F);
      const yr = E.longRun(c.cfg, 365, {});
      c.M.raws.forEach(r => { perDay[r] = (perDay[r] || 0) + yr.raw[r] / 365; });
      c.M.finals.forEach((f, i) => { if (yr.Ns[i]) finals.push({ f, perDay: yr.Ns[i] * f.yield / 365 }); });
    });
    const raws = Object.keys(perDay).filter(r => perDay[r] > 0).sort((a, b) => perDay[b] - perDay[a]);
    const { now, cap } = state.bag;
    let html = '', right = '填負重就能算';
    if (now != null && cap) {
      const carried = sumWeight(allMaterials());
      const other = Math.max(0, now - carried);
      // 中間材料、不在計畫裡的原料、其他設備的材料，照樣佔空間
      const fixedW = carried - sumWeight(raws);
      const budget = cap - other - fixedW;
      const rateW = raws.reduce((s, r) => s + perDay[r] * weightOf(r), 0) + finals.reduce((s, x) => s + x.perDay * weightOf(x.f.name), 0);
      const days = budget > 0 && rateW > 0 ? budget / rateW : 0;
      if (days < 0.5) {
        right = '空間不夠';
        html += '<p class="warnline" style="margin-top:0">背包空間太少，原料帶不到半天份</p>';
      } else {
        right = `可撐 ${days.toFixed(1)} 天`;
        html += `<p class="muted" style="margin:0 0 4px">照「帶到」的量帶滿，大約每 ${days.toFixed(1)} 天去挖一次</p>` +
          '<div class="tablewrap"><table><thead><tr><th>原料</th><th class="num">帶到</th><th class="num">現在</th><th class="num">再挖</th></tr></thead><tbody>' +
          raws.map(r => {
            const target = Math.floor(perDay[r] * days), have = state.inv[r] || 0, more = target - have;
            return `<tr><td>${named(r)}</td><td class="num">${num(target)}</td><td class="num">${num(have)}</td>` +
              (more > 0 ? `<td class="num short">${num(more)}</td>` : '<td class="num over">夠</td>') + '</tr>';
          }).join('') + '</tbody></table></div>';
      }
    } else {
      html += '<p class="muted" style="margin:0 0 4px">在「材料」填背包總負重、在「設定」填負重上限</p>';
    }
    html += '<h4>每週大約要挖</h4><div class="tablewrap"><table><thead><tr><th>原料</th><th class="num">每週</th><th class="num">負重</th></tr></thead><tbody>' +
      raws.map(r => { const wk = Math.round(perDay[r] * 7); return `<tr><td>${named(r)}</td><td class="num">${num(wk)}</td><td class="num">${fmtW(wk * weightOf(r))}</td></tr>`; }).join('') +
      '</tbody></table></div>';
    fold('f-bag', right, html);
  }

  // ---------- 材料 ----------
  function renderMat() {
    const facs = enabledFacs();
    setEmpty('mat', !facs.length);
    if (!facs.length) {
      $('invBox').innerHTML = `<div class="card">${guide('先選加工台', '到「設定」打開你要用的加工設備，這裡就會列出每台要用的材料讓你填。', 'set', '去設定')}</div>`;
    } else {
      $('invBox').innerHTML = facs.map((F, i) => {
        const c = ctxOf(F);
        const names = c.raws.concat(c.inters);
        return `<details class="card sect" data-sect="${F.id}"${i < 2 ? ' open' : ''}><summary>${facW(F)}${F.short}加工<small data-filled="${F.id}"></small></summary>` +
          `<div class="inv">${names.map(n => `<label class="slotc">${tile(n)}<span class="cap">${nm(n)}</span>` +
            `<input type="number" min="0" step="1" inputmode="numeric" data-inv="${esc(n)}" value="${state.inv[n] || 0}" aria-label="${esc(n)}"></label>`).join('')}</div></details>`;
      }).join('');
    }
    updateFilled();
    $('wNow').value = state.bag.now != null ? state.bag.now : '';
    updateInvWeight();
    renderQueues();
  }

  function updateFilled() {
    enabledFacs().forEach(F => {
      const el = document.querySelector(`[data-filled="${F.id}"]`);
      if (!el) return;
      const c = ctxOf(F);
      const n = c.raws.concat(c.inters).filter(k => state.inv[k] > 0).length;
      el.textContent = n ? `已填 ${n} 樣` : '還沒填';
    });
  }

  function queueSummary(F) {
    const now = currentNow();
    const live = state.queues[F.id].filter(q => q.end > now);
    if (!live.length) return '空的';
    const m = Math.ceil((live[0].end - now) / MIN);
    return `${live[0].item} 剩 ${Math.floor(m / 60)}:${pad(m % 60)}` + (live.length > 1 ? `，排 ${live.length - 1} 個` : '');
  }

  function queueSlots(F) {
    const now = currentNow();
    const live = state.queues[F.id].filter(q => q.end > now);
    let html = '';
    for (let i = 0; i < shared.slots; i++) {
      const q = live[i];
      html += q ? `<span class="qslot ${i ? 'qn' : 'q1'}" title="${esc(q.item)}・${fmt(q.end)} 做好">${img(iconSrc(q.item), q.item)}</span>` : '<span class="qslot"></span>';
    }
    return html;
  }

  function renderQueues() {
    const facs = planFacs();
    if (!facs.length) { $('queues').innerHTML = '<p class="muted" style="margin:0">沒有要排程的加工台</p>'; return; }
    $('queues').innerHTML = facs.map(F => `<div class="q" data-fq="${F.id}"><div class="qhead">${facW(F)}<span class="t"><b>${F.short}</b> <span class="muted" data-qsum>${queueSummary(F)}</span></span>` +
      `<button type="button" class="link" data-qopen="${F.id}">改</button></div><div class="qslots" data-qslots>${queueSlots(F)}</div>` +
      '<div class="qedit" hidden></div></div>').join('');
  }

  function openQueueEditor(F) {
    const box = document.querySelector(`[data-fq="${F.id}"] .qedit`);
    if (!box.hidden) { box.hidden = true; return; }
    const now = currentNow();
    const live = state.queues[F.id].filter(q => q.end > now);
    const opts = '<option value="">（空）</option>' + F.items.map(it => `<option>${it.name}</option>`).join('');
    let rows = '';
    for (let i = 0; i < shared.slots; i++) {
      rows += `<div class="qrow"><span class="muted">${i === 0 ? '做中' : '排隊 ' + i}</span><select data-q="${i}">${opts}</select>` +
        (i === 0 ? '<span class="rem">剩 <input type="number" min="0" data-qh> 小時 <input type="number" min="0" max="59" data-qm> 分</span>' : '') +
        `<span class="qend" data-qend="${i}"></span></div>`;
    }
    box.innerHTML = `<div class="choice"><label><input type="radio" name="busy-${F.id}" value="no"${live.length ? '' : ' checked'}> 空的</label>` +
      `<label><input type="radio" name="busy-${F.id}" value="yes"${live.length ? ' checked' : ''}> 有在做</label></div>` +
      `<div class="qrows"${live.length ? '' : ' hidden'}>${rows}</div>`;
    box.querySelectorAll('[data-q]').forEach((sel, i) => { sel.value = live[i] ? live[i].item : ''; });
    const m = live[0] ? Math.ceil((live[0].end - now) / MIN) : 0;
    box.querySelector('[data-qh]').value = Math.floor(m / 60);
    box.querySelector('[data-qm]').value = m % 60;
    box.hidden = false;
    updateQueueEnds(F);
  }

  function readQueue(F) {
    const box = document.querySelector(`[data-fq="${F.id}"] .qedit`);
    if (!box || box.hidden) return;
    const busy = box.querySelector(`input[name="busy-${F.id}"]:checked`);
    const yes = !!busy && busy.value === 'yes';
    box.querySelector('.qrows').hidden = !yes;
    if (!yes) { state.queues[F.id] = []; return; }
    const now = currentNow();
    const q = [];
    let prev = null;
    box.querySelectorAll('[data-q]').forEach(sel => {
      const name = sel.value;
      if (!name) return;
      const it = F.byName[name];
      let end;
      if (prev === null) {
        const rem = ((+box.querySelector('[data-qh]').value || 0) * 60 + (+box.querySelector('[data-qm]').value || 0)) * MIN;
        end = now + (rem > 0 ? rem : it.time * 1000);
      } else {
        end = prev + it.time * 1000;
      }
      q.push({ item: name, end });
      prev = end;
    });
    state.queues[F.id] = q;
  }

  function updateQueueEnds(F) {
    const box = document.querySelector(`[data-fq="${F.id}"]`);
    box.querySelectorAll('[data-qend]').forEach(el => {
      const q = state.queues[F.id][+el.dataset.qend];
      el.textContent = q && q.end > currentNow() ? `${fmt(q.end)} 做好` : '';
    });
    box.querySelector('[data-qsum]').textContent = queueSummary(F);
    box.querySelector('[data-qslots]').innerHTML = queueSlots(F);
  }

  // ---------- 設定 ----------
  function renderSet() {
    $('facSet').innerHTML = FAC.map(F => {
      const on = state.enabled.includes(F.id), g = state.goals[F.id];
      const value = g.targets.join('|');
      const single = g.targets.length === 1;
      return `<div class="set${on ? '' : ' off'}" data-fs="${F.id}"><input type="checkbox" class="sw" data-on${on ? ' checked' : ''} aria-label="${F.name}">` +
        `<span class="ficon">${facW(F)}</span><span class="fname">${F.short}</span>` + (on
        ? `<span class="sel"><select data-target aria-label="目標">${targetOptions(F).map(([v, t]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${t}</option>`).join('')}</select>` +
          (single ? `<select data-mode aria-label="數量"><option value="max"${g.mode === 'max' ? ' selected' : ''}>越多越好</option>` +
            `<option value="fixed"${g.mode === 'fixed' ? ' selected' : ''}>做幾個</option></select>` : '') +
          (single && g.mode === 'fixed' ? `<input type="number" min="1" step="1" data-amount value="${g.amount}" aria-label="個數">` : '') + '</span>'
        : '<span class="muted" style="margin-left:auto">不用</span>') + '</div>';
    }).join('');
    renderPainters();
    $('wCap').value = state.bag.cap != null ? state.bag.cap : '';
    $('member').checked = state.member;
    renderAdvanced();
  }

  function renderAdvanced() {
    $('autoNow').checked = state.autoNow;
    $('customNow').disabled = state.autoNow;
    $('customNow').value = toLocalInput(currentNow());
    $('period').value = state.period;
    const we = E.weekStart(currentNow(), shared.reset) + 7 * DAY;
    const opt = $('period').options;
    opt[0].textContent = '自動（這週剩不到 1 天就算下週）';
    opt[1].textContent = `這週（到 ${fmt(we)}）`;
    opt[2].textContent = `下週（到 ${fmt(we + 7 * DAY)}）`;
    const ws = E.weekStart(Date.now(), shared.reset);
    const maxFacs = planFacs().filter(F => state.goals[F.id].mode === 'max');
    $('finalsBox').innerHTML = flat(maxFacs.map(F => ctxOf(F).M.finals)).map(f =>
      `<label class="inp">這週已做好的${f.name}<input type="number" min="0" step="1" data-final="${esc(f.name)}" value="${finalsOf(f.name, ws)}"></label>`).join('');
    const facs = planFacs();
    if (!facs.some(F => F.id === state.lrFac)) state.lrFac = facs.length ? facs[0].id : null;
    $('lrFac').innerHTML = facs.map(F => `<option value="${F.id}"${F.id === state.lrFac ? ' selected' : ''}>${F.short}：${state.goals[F.id].targets.join('＋')}</option>`).join('');
    $('lrBox').hidden = !facs.length;
  }

  function renderPainters() {
    const hourLabels = [];
    for (let h = 0; h <= 24; h += 4) hourLabels.push(`<span style="left:${(h / 24 * 100).toFixed(3)}%">${pad((DAY_START / 60 + h) % 24)}</span>`);
    $('painters').innerHTML = PAINTERS.map(([kind, title]) =>
      `<div class="painter" data-kind="${kind}"><div class="painter-head"><b>${title}</b>` +
      `<button type="button" class="link" data-clear="${kind}">清空</button></div>` +
      `<div class="hours">${hourLabels.join('')}</div>` +
      `<div class="bar" style="grid-template-columns:repeat(${SLOT_COUNT},1fr)">` +
      state.slots[kind].map((on, i) => `<div class="cell${on ? ' on' : ''}" data-i="${i}" title="${fmtMin(DAY_START + i * SLOT_MIN)}–${fmtMin(DAY_START + (i + 1) * SLOT_MIN, true)}"></div>`).join('') +
      '</div><div class="summary"></div></div>').join('');
    PAINTERS.forEach(([kind]) => updatePainterSummary(kind));
  }

  function updatePainterSummary(kind) {
    const el = document.querySelector(`.painter[data-kind="${kind}"] .summary`);
    const ranges = slotsToRanges(state.slots[kind]);
    el.textContent = ranges.length ? rangesText(ranges) : '還沒畫';
    el.classList.toggle('none', !ranges.length);
  }

  // 按住拖曳畫格子；從已畫的格子開始拖就是擦掉
  function bindPainters() {
    let drag = null;
    const cellIndex = (bar, clientX) => {
      const r = bar.getBoundingClientRect();
      return Math.max(0, Math.min(SLOT_COUNT - 1, Math.floor((clientX - r.left) / r.width * SLOT_COUNT)));
    };
    const paintTo = i => {
      const from = Math.min(drag.last, i), to = Math.max(drag.last, i);
      for (let k = from; k <= to; k++) {
        state.slots[drag.kind][k] = drag.value;
        drag.cells[k].classList.toggle('on', !!drag.value);
      }
      drag.last = i;
      updatePainterSummary(drag.kind);
    };
    $('painters').addEventListener('pointerdown', e => {
      const bar = e.target.closest('.bar');
      if (!bar || e.button > 0) return;
      e.preventDefault();
      const kind = bar.closest('.painter').dataset.kind;
      const i = cellIndex(bar, e.clientX);
      drag = { kind, bar, cells: bar.children, last: i, value: state.slots[kind][i] ? 0 : 1, id: e.pointerId };
      bar.setPointerCapture(e.pointerId);
      paintTo(i);
    });
    $('painters').addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return;
      paintTo(cellIndex(drag.bar, e.clientX));
    });
    const end = e => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      save();
    };
    $('painters').addEventListener('pointerup', end);
    $('painters').addEventListener('pointercancel', end);
    $('painters').addEventListener('click', e => {
      const kind = e.target.dataset && e.target.dataset.clear;
      if (!kind) return;
      state.slots[kind] = new Array(SLOT_COUNT).fill(0);
      save();
      renderPainters();
    });
  }

  // ---------- 長期試算 ----------
  function renderLongRun() {
    const F = facById(state.lrFac);
    if (!F) return;
    const c = ctxOf(F);
    const v = $('lrDays').value;
    const days = v === 'custom' ? Math.max(1, parseInt($('lrCustom').value, 10) || 0) : +v;
    const inv = $('lrUseInv').checked ? state.inv : {};
    const r = E.longRun(c.cfg, days, inv);
    const made = c.M.finals.map((f, i) => (r.Ns[i] ? `<b>${num(r.Ns[i] * f.yield)}</b> 個${f.name}` : '')).filter(Boolean).join('、');
    let html = `<p class="lead">${days} 天最多 ${made || '<b>0</b> 個'}</p><p class="muted" style="margin:0">照作息會有空轉，實際通常少一點</p>`;
    html += '<div class="tablewrap"><table><thead><tr><th>原料</th><th class="num">總共</th><th class="num">每週</th></tr></thead><tbody>' +
      c.M.raws.filter(k => r.raw[k] > 0).sort((a, b) => r.raw[b] - r.raw[a])
        .map(k => `<tr><td>${named(k)}</td><td class="num">${num(r.raw[k])}</td><td class="num">${num(Math.round(r.raw[k] / days * 7))}</td></tr>`).join('') +
      '</tbody></table></div>';
    $('lrOut').innerHTML = html;
  }

  // ---------- 製作 ----------
  const CR = window.CP_CRAFT || { cats: [], weights: {}, src: {} };
  const RECIPE = {}, CAT_OF_RECIPE = {};
  const PRODUCT_W = {};
  CR.cats.forEach(c => c.subs.forEach(s => s.items.forEach(r => {
    RECIPE[r.name] = r; CAT_OF_RECIPE[r.name] = { c, s };
    if (r.w != null) PRODUCT_W[r.item] = r.w;
  })));
  const NOTE_TAG = { '橘': ['橘', 'o'], '粉': ['粉', 'k'], '灰': ['灰', 'y'] };
  const CARD_LIMIT = 120;
  let crShowAll = false;

  function craftState() {
    const c = state.craft = state.craft || {};
    if (!CR.cats.some(x => x.id === c.cat)) c.cat = 'food';
    c.list = c.list || {};
    Object.keys(c.list).forEach(k => { if (!RECIPE[k] || !(c.list[k] > 0)) delete c.list[k]; });
    c.q = c.q || '';
    return c;
  }
  const catById = id => CR.cats.find(x => x.id === id);

  function renderCraft() {
    const cs = craftState();
    const counts = {};
    Object.keys(cs.list).forEach(k => { const id = CAT_OF_RECIPE[k].c.id; counts[id] = (counts[id] || 0) + 1; });
    $('crCats').innerHTML = CR.cats.map(c => `<button type="button" class="cat${c.id === cs.cat && !cs.q ? ' on' : ''}" data-cat="${c.id}">` +
      `${img('icons/ui/cat_' + c.id + '.png', '')}<span class="l">${c.name}</span>${counts[c.id] ? `<span class="cnt">${counts[c.id]}</span>` : ''}</button>`).join('');
    $('crSearch').value = cs.q;
    renderCraftFilters();
    renderCraftCards();
    renderCraftSide();
  }

  function renderCraftFilters() {
    const cs = state.craft, cat = catById(cs.cat);
    const chip = (attr, v, label, on) => `<button type="button" data-${attr}="${esc(v)}"${on ? ' class="on"' : ''}>${label}</button>`;
    if (cs.q) { $('crGroups').innerHTML = ''; $('crSubs').innerHTML = ''; return; }
    const groups = uniq(cat.subs.map(s => s.group).filter(Boolean));
    if (groups.length) {
      if (!groups.includes(cs.group)) cs.group = groups[0];
      $('crGroups').innerHTML = groups.map(g => chip('grp', g, g, g === cs.group)).join('');
    } else {
      cs.group = null;
      $('crGroups').innerHTML = '';
    }
    const subs = cat.subs.filter(s => !groups.length || s.group === cs.group);
    if (!subs.some(s => s.name === cs.sub)) cs.sub = '';
    $('crSubs').innerHTML = subs.length > 1 ? chip('sub', '', '全部', !cs.sub) + subs.map(s => chip('sub', s.name, s.name, s.name === cs.sub)).join('') : '';
  }

  function craftCardList() {
    const cs = state.craft;
    if (cs.q) {
      const q = cs.q.trim();
      return flat(CR.cats.map(c => flat(c.subs.map(s => s.items)))).filter(r => r.name.includes(q) || r.item.includes(q));
    }
    const cat = catById(cs.cat);
    return flat(cat.subs.filter(s => (!cs.group || s.group === cs.group) && (!cs.sub || s.name === cs.sub)).map(s => s.items));
  }

  function renderCraftCards() {
    const cs = state.craft;
    const all = craftCardList();
    const list = crShowAll ? all : all.slice(0, CARD_LIMIT);
    const card = r => {
      const n = cs.list[r.name] || 0;
      const tag = r.note ? (NOTE_TAG[r.note] ? `<span class="tag ${NOTE_TAG[r.note][1]}">${NOTE_TAG[r.note][0]}</span>` : '<span class="tag">另一種</span>') : '';
      const label = r.note && NOTE_TAG[r.note] ? r.item : r.name.replace(/（.*）$/, '');
      return `<button type="button" class="rc${n ? ' on' : ''}" data-add="${esc(r.name)}" title="${esc(r.name)}：${esc(Object.keys(r.mats).map(k => k + ' ' + r.mats[k]).join('、'))}">` +
        tag + (n ? `<span class="cnt">${n}</span>` : '') + rtile(r, '') + `<span class="rn">${esc(label)}</span>` +
        ((r.yield || 1) > 1 ? `<span class="y">一次 ${r.yield} 個</span>` : '') + '</button>';
    };
    let html = list.map(card).join('');
    if (!all.length) html = `<p class="empty more">${cs.q ? '找不到「' + esc(cs.q) + '」' : '沒有東西'}</p>`;
    if (all.length > list.length) html += `<button type="button" class="btn more" style="background:var(--teal);color:#c9f2f5;box-shadow:none" data-showall>再顯示 ${all.length - list.length} 樣</button>`;
    $('crCards').innerHTML = html;
  }

  // 製作成品的格子：先用這個配方自己的圖示（同名不同色的橘／粉分開），沒有就用基本名；裝飾再沒有就用箱子
  // 武器、防具照遊戲畫面的品級光：粉＝史詩、橘＝傳說
  const rtile = (r, cls) => {
    const deco = CAT_OF_RECIPE[r.name].c.id === 'deco';
    const fb = r.name !== r.item ? iconSrc(r.item) : (deco ? 'icons/ui/decobox.png' : '');
    return `<span class="tile ${r.grade ? 'g-' + r.grade : rarOf(r.item)} ${cls}" title="${esc(r.name)}">${img(iconSrc(r.name), r.item, fb)}</span>`;
  };

  const craftWeight = n => {
    const w = shared.weights || {};
    if (w[n] != null) return w[n];
    if (CR.weights[n] != null) return CR.weights[n];
    if (PRODUCT_W[n] != null) return PRODUCT_W[n];
    return shared.defaultWeight || 0;
  };

  function renderCraftSide() {
    const cs = state.craft;
    const names = Object.keys(cs.list);
    // 想做的
    let html = `<h3>想做的<span class="sub">${names.length ? names.length + ' 樣' : '點左邊的卡片加入'}</span></h3>`;
    if (!names.length) {
      html += '<p class="empty">還沒選，數量沒有上限</p>';
    } else {
      html += names.map(k => {
        const r = RECIPE[k], n = cs.list[k], y = r.yield || 1, where = CAT_OF_RECIPE[k];
        return `<div class="pick">${rtile(r, 'sm')}<span class="t">${esc(r.name)}<small>${where.c.name}・${where.s.name}${y > 1 ? `・共 ${num(n * y)} 個` : ''}${r.instant ? '・立即製作' : ''}</small></span>` +
          `<span class="stepper"><button type="button" data-dec="${esc(k)}" aria-label="減少">−</button>` +
          `<input type="number" min="0" step="1" inputmode="numeric" data-cnt="${esc(k)}" value="${n}" aria-label="${esc(k)} 次數">` +
          `<button type="button" data-inc="${esc(k)}" aria-label="增加">+</button></span></div>`;
      }).join('') + '<div style="text-align:right;margin-top:8px"><button type="button" class="link" data-clearcraft>全部清掉</button></div>';
    }
    $('crPicked').innerHTML = html;
    if (!names.length) { $('crMats').innerHTML = '<h3>總共要的材料</h3><p class="empty">選好想做的，這裡會算出全部材料和負重</p>'; $('crPre').hidden = true; $('crGather').hidden = true; return; }

    const picks = names.map(k => ({ recipe: RECIPE[k], n: cs.list[k] }));
    const P = E.craftPlan(D, CR, picks, state.inv);
    // 總共要的材料：背包有 / 要
    const mats = Object.keys(P.direct);
    let wNeed = 0, wShort = 0;
    mats.forEach(k => { wNeed += P.direct[k] * craftWeight(k); wShort += Math.max(0, P.direct[k] - (state.inv[k] || 0)) * craftWeight(k); });
    const wOut = picks.reduce((s, p) => s + p.n * (p.recipe.yield || 1) * (p.recipe.w || 0), 0);
    html = `<h3>總共要的材料<span class="sub">背包有 / 要</span></h3><div class="mats">` + mats.map(k => {
      const have = state.inv[k] || 0, need = P.direct[k];
      return `<label class="slotc">${tile(k)}<span class="cap">${nm(k)}</span>` +
        `<span class="need ${have >= need ? 'ok' : 'short'}">${num(have)} / ${num(need)}</span>` +
        `<input type="number" min="0" step="1" inputmode="numeric" data-crinv="${esc(k)}" value="${have}" aria-label="背包裡的${esc(k)}"></label>`;
    }).join('') + '</div>';
    const { now: bagNow, cap } = state.bag;
    html += `<div class="tot"><span class="muted">全部材料的負重</span><span class="w">${img('icons/ui/weight.png', '')}${fmtW(wNeed)}</span></div>`;
    const lines = [];
    if (wShort > 0) lines.push(`背包裡還缺的材料共 ${fmtW(wShort)} 負重`);
    if (cap && bagNow != null) {
      const room = cap - bagNow;
      lines.push(room >= wShort ? `背包還能放 ${fmtW(room)}，帶得下` : `<span class="amt">背包只剩 ${fmtW(Math.max(0, room))}，放不下，要分幾趟</span>`);
    }
    if (wOut > 0) lines.push(`做好的成品共 ${fmtW(wOut)} 負重`);
    if (lines.length) html += `<p class="muted" style="margin:6px 0 0;text-align:right">${lines.join('<br>')}</p>`;
    $('crMats').innerHTML = html;

    // 要先做的（製作）＋要先加工的
    const crafts = Object.keys(P.crafts), procIds = Object.keys(P.procs);
    $('crPre').hidden = !crafts.length && !procIds.length;
    if (!$('crPre').hidden) {
      let h = '<h3>要先做的<span class="sub">只列出來，不會自動排</span></h3><div class="pre">';
      if (crafts.length) {
        h += `<div class="grp"><div class="gh">${img('icons/ui/craft.png', '')}先製作</div><div class="row2">` +
          crafts.map(k => { const r = RECIPE[Object.keys(RECIPE).find(n => RECIPE[n].item === k)] || {}; const y = r.yield || 1;
            return `<span class="it">${tile(k, '×' + P.crafts[k] * y, 'sm')}<span>${nm(k)}<br><span class="muted">做 ${P.crafts[k]} 次</span></span></span>`; }).join('') + '</div></div>';
      }
      procIds.forEach(fid => {
        const g = P.procs[fid], F = facById(fid);
        h += `<div class="grp"><div class="gh">${facW(F)}${F.short}加工<span class="tm">${img('icons/ui/sand.png', '')}約 ${fmtDur(g.time)}</span></div><div class="row2">` +
          Object.keys(g.items).map(k => { const y = F.byName[k].yield;
            return `<span class="it">${tile(k, '×' + g.items[k] * y, 'sm')}<span>${nm(k)}<br><span class="muted">加工 ${g.items[k]} 次</span></span></span>`; }).join('') + '</div></div>';
      });
      h += `<p class="muted" style="margin:10px 0 0">時間是一台設備從頭做到尾的總和（${state.member ? '有會員' : '沒有會員'}）。要排進加工排程，到「設定」把那台的目標改成這些東西。</p></div>`;
      $('crPre').innerHTML = h;
    }
    // 要去採／買
    const gk = Object.keys(P.gather).sort((a, b) => P.gather[b] * craftWeight(b) - P.gather[a] * craftWeight(a));
    $('crGather').hidden = !gk.length;
    if (gk.length) {
      const gw = gk.reduce((s, k) => s + P.gather[k] * craftWeight(k), 0);
      $('crGather').innerHTML = `<h3>要去採／買<span class="sub">${gk.length} 樣・共 ${fmtW(gw)} 負重</span></h3><ul class="plain">` + gk.map(k => {
        const hint = CR.src[k] || (shared.gatherHints || {})[k] || '';
        return `<li>${tile(k, null, 'sm')}<span class="t">${nm(k)} <span class="amt">${num(P.gather[k])}</span>` +
          `<small>負重 ${fmtW(P.gather[k] * craftWeight(k))}${hint ? '・' + esc(hint) : ''}</small></span></li>`;
      }).join('') + '</ul>';
    }
  }

  function setCraftCount(name, n) {
    const cs = craftState();
    n = Math.max(0, Math.min(99999, Math.floor(n) || 0));
    if (n) cs.list[name] = n; else delete cs.list[name];
    save();
  }

  function bindCraft() {
    $('crCats').addEventListener('click', e => {
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      const cs = craftState();
      cs.cat = b.dataset.cat; cs.group = null; cs.sub = ''; cs.q = ''; crShowAll = false;
      save(); renderCraft();
    });
    $('crGroups').addEventListener('click', e => {
      const b = e.target.closest('[data-grp]'); if (!b) return;
      state.craft.group = b.dataset.grp; state.craft.sub = ''; crShowAll = false; save(); renderCraftFilters(); renderCraftCards();
    });
    $('crSubs').addEventListener('click', e => {
      const b = e.target.closest('[data-sub]'); if (!b) return;
      state.craft.sub = b.dataset.sub; crShowAll = false; save(); renderCraftFilters(); renderCraftCards();
    });
    $('crSearch').addEventListener('input', e => {
      const cs = craftState(); const had = !!cs.q;
      cs.q = e.target.value; crShowAll = false; save();
      if (had !== !!cs.q) renderCraft(); else renderCraftCards();
      $('crSearch').focus();
    });
    $('crCards').addEventListener('click', e => {
      if (e.target.closest('[data-showall]')) { crShowAll = true; renderCraftCards(); return; }
      const b = e.target.closest('[data-add]'); if (!b) return;
      const k = b.dataset.add;
      setCraftCount(k, (state.craft.list[k] || 0) + 1);
      renderCraftCards(); renderCraftSide();
      $('crCats').querySelectorAll('.cat').forEach(() => {});
    });
    const side = e => {
      const t = e.target;
      if (t.dataset.inc) setCraftCount(t.dataset.inc, (state.craft.list[t.dataset.inc] || 0) + 1);
      else if (t.dataset.dec) setCraftCount(t.dataset.dec, (state.craft.list[t.dataset.dec] || 0) - 1);
      else if (t.matches('[data-clearcraft]')) { if (!confirm('要清掉想做的清單嗎？')) return; state.craft.list = {}; save(); }
      else return;
      renderCraft();
    };
    $('crPicked').addEventListener('click', side);
    $('crPicked').addEventListener('change', e => { if (e.target.dataset.cnt) { setCraftCount(e.target.dataset.cnt, +e.target.value); renderCraft(); } });
    // 背包數量：打字時先存，離開欄位再重算（不然一直重畫，游標會跑掉）
    $('crMats').addEventListener('input', e => {
      const k = e.target.dataset.crinv; if (!k) return;
      state.inv[k] = Math.max(0, parseInt(e.target.value, 10) || 0); save();
    });
    $('crMats').addEventListener('change', e => { if (e.target.dataset.crinv) renderCraftSide(); });
  }

  // ---------- 事件 ----------
  function bind() {
    $('tabs').addEventListener('click', e => { if (e.target.dataset.tab) showTab(e.target.dataset.tab); });
    document.addEventListener('click', e => { if (e.target.dataset && e.target.dataset.go) showTab(e.target.dataset.go); });

    // 材料
    $('invBox').addEventListener('input', e => {
      const n = e.target.dataset.inv;
      if (!n) return;
      state.inv[n] = Math.max(0, parseInt(e.target.value, 10) || 0);
      document.querySelectorAll('[data-inv]').forEach(el => { if (el !== e.target && el.dataset.inv === n) el.value = state.inv[n]; });
      save();
      updateFilled();
      updateInvWeight();
    });
    $('wNow').oninput = e => { const v = parseFloat(e.target.value); state.bag.now = isNaN(v) ? null : Math.max(0, v); save(); updateInvWeight(); };
    $('queues').addEventListener('click', e => {
      const id = e.target.dataset && e.target.dataset.qopen;
      if (id) openQueueEditor(facById(id));
    });
    const onQueue = e => {
      const box = e.target.closest('[data-fq]');
      if (!box) return;
      const F = facById(box.dataset.fq);
      readQueue(F);
      save();
      updateQueueEnds(F);
    };
    $('queues').addEventListener('change', onQueue);
    $('queues').addEventListener('input', e => { if (e.target.matches('[data-qh],[data-qm]')) onQueue(e); });

    // 設定
    $('facSet').addEventListener('change', e => {
      const row = e.target.closest('[data-fs]');
      if (!row) return;
      const F = facById(row.dataset.fs), g = state.goals[F.id];
      if (e.target.matches('[data-on]')) {
        const on = new Set(state.enabled);
        if (e.target.checked) on.add(F.id); else on.delete(F.id);
        state.enabled = FAC.map(x => x.id).filter(x => on.has(x));
      } else if (e.target.matches('[data-target]')) {
        // 換目標就重新開始算；很快做完、要守著的低階預設「做幾個」
        g.targets = e.target.value ? e.target.value.split('|') : [];
        g.made = 0; g.since = Date.now();
        if (g.targets.length === 1 && isLow(F.byName[g.targets[0]])) g.mode = 'fixed';
        state.goals[F.id] = normGoal(F, g);
      } else if (e.target.matches('[data-mode]')) {
        g.mode = e.target.value; g.made = 0; g.since = Date.now();
      } else if (e.target.matches('[data-amount]')) {
        g.amount = Math.max(1, parseInt(e.target.value, 10) || DEFAULT_AMOUNT);
      }
      save();
      renderSet();
    });
    $('member').onchange = e => {
      state.member = e.target.checked;
      E.applyMember(D, state.member);
      Object.keys(ctxCache).forEach(k => { delete ctxCache[k]; });  // 時間變了，算過的設定要重算
      save();
    };
    $('wCap').oninput = e => { const v = parseFloat(e.target.value); state.bag.cap = isNaN(v) ? null : Math.max(0, v); save(); updateHeaderWeight(); };
    $('autoNow').onchange = e => {
      state.autoNow = e.target.checked;
      if (!state.autoNow && !state.customNow) state.customNow = Math.floor(Date.now() / MIN) * MIN;
      save(); renderAdvanced();
    };
    $('customNow').onchange = e => {
      const t = new Date(e.target.value).getTime();
      if (!isNaN(t)) { state.customNow = t; save(); renderAdvanced(); }
    };
    $('period').onchange = e => { state.period = e.target.value; save(); };
    $('finalsBox').addEventListener('input', e => {
      const name = e.target.dataset.final;
      if (!name) return;
      state.finals[name] = { periodStart: E.weekStart(Date.now(), shared.reset), count: Math.max(0, parseInt(e.target.value, 10) || 0) };
      save();
    });
    $('lrFac').onchange = e => { state.lrFac = e.target.value; save(); $('lrOut').innerHTML = ''; };
    $('lrDays').onchange = () => { $('lrCustomRow').hidden = $('lrDays').value !== 'custom'; };
    $('lrRun').onclick = renderLongRun;
    $('resetAll').onclick = () => {
      if (!confirm('要清除加工台、目標、材料、佇列和上線時間嗎？')) return;
      state.enabled = []; state.inv = {}; state.finals = {}; state.splits = {}; state.craft = null;
      FAC.forEach(F => { state.queues[F.id] = []; state.goals[F.id] = normGoal(F, null); });
      state.slots = emptySlots(); state.bag = { now: null, cap: null }; state.period = 'auto'; state.autoNow = true; state.customNow = null;
      updateHeaderWeight();
      state.member = true; E.applyMember(D, true); Object.keys(ctxCache).forEach(k => { delete ctxCache[k]; });
      save(); renderSet();
    };
  }

  function showMoved(moved) {
    const keys = Object.keys(moved);
    if (!keys.length) return;
    $('notice').textContent = `做好的已放進庫存：${keys.map(k => `${k} ${moved[k]}`).join('、')}`;
    $('notice').hidden = false;
  }

  function init() {
    updateHeaderWeight();
    showMoved(settleQueue(Date.now()));
    save();
    // 設定好了就直接看結果，還沒設定好就從 ① 設定開始
    showTab(state.enabled.length && (hasSchedule() || !planFacs().length) ? 'result' : 'set');
  }

  bind();
  bindPainters();
  bindCraft();
  init();
  // 用現在時間、停在「結果」時，每分鐘更新一次
  setInterval(() => {
    if (!state.autoNow || tab !== 'result') return;
    showMoved(settleQueue(Date.now()));
    save();
    compute();
  }, 60 * 1000);
})();
