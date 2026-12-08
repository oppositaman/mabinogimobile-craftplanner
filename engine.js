// 排程引擎：純計算，不碰畫面。時間一律用毫秒時間戳。
(function (root) {
  'use strict';

  const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const SESSION_MIN_LEFT = 20 * MIN;  // 時段剩不到這麼久就不再開低階衝刺
  const LEAVE_EARLY = 6 * MIN;        // 每個時段結束前幾分鐘補一次
  const CHECK_EVERY = 3 * HOUR;       // 長時段內每隔多久補一次
  const NOW_WINDOW = 30 * MIN;        // 不在作息時段內打開工具時，假設還會在線這麼久

  // 一台設備可以有好幾條升階鏈（布料加工：布料、絲綢），共用同一條佇列
  function model(cfg) {
    const byName = {};
    const items = [];
    const chains = (cfg.chains || [{ final: cfg.final, items: cfg.items }]).map((c, ci) => {
      const list = c.items.map((it, i) => {
        const m = Object.assign({}, it, { depth: i, chain: ci, dur: it.time * SEC, low: it.time <= cfg.attendSeconds });
        // 同一個成品的幾種做法，第一種是預設
        m.variants = [it.inputs].concat((it.alt || []).map(a => a.inputs));
        byName[m.name] = m;
        items.push(m);
        return m;
      });
      return { final: byName[c.final], items: list, low: list.filter(it => it.low), high: list.filter(it => !it.low) };
    });
    // 不是這次目標、但可能還在佇列裡的東西：只用來算佇列佔的時間和做好後的數量
    (cfg.others || []).forEach(it => {
      if (byName[it.name]) return;
      byName[it.name] = Object.assign({}, it, { depth: 0, chain: -1, dur: it.time * SEC, low: it.time <= cfg.attendSeconds,
        variants: [it.inputs].concat((it.alt || []).map(a => a.inputs)), other: true });
    });
    const raws = [];
    items.forEach(it => it.variants.forEach(v => Object.keys(v).forEach(k => {
      if (!byName[k] && !raws.includes(k)) raws.push(k);
    })));
    // 高階候選依階層由低到高，同一階時照鏈的順序（只有一條鏈時就是原本的順序）
    const high = items.filter(it => !it.low).sort((a, b) => a.depth - b.depth || a.chain - b.chain);
    return {
      cfg, byName, items, raws, chains,
      finals: chains.map(c => c.final),
      final: chains[0].final,
      low: items.filter(it => it.low),
      high,
      slots: cfg.slots || 6
    };
  }

  // 每條鏈要做幾次成品：數字（只有一條鏈）或陣列
  const asNs = (M, N) => (Array.isArray(N) ? N : [N].concat(new Array(M.chains.length - 1).fill(0)));

  // "07:30-09:00, 20:00-03:00" → [[450, 540], [1200, 1620]]（分鐘，跨日的結束 +1440）
  function parseRanges(text) {
    const out = [];
    const re = /(\d{1,2})[:：](\d{2})\s*[-~–—至到]\s*(\d{1,2})[:：](\d{2})/g;
    let m;
    while ((m = re.exec(String(text || '')))) {
      const s = +m[1] * 60 + +m[2];
      let e = +m[3] * 60 + +m[4];
      if (e <= s) e += 1440;
      out.push([s, e]);
    }
    return out;
  }

  function buildWindows(schedule, from, to) {
    // 可以給文字（"07:30-09:00, ..."）或直接給 [[開始分鐘, 結束分鐘], ...]
    const rangesOf = v => (Array.isArray(v) ? v : parseRanges(v));
    const weekday = rangesOf(schedule.weekday), weekend = rangesOf(schedule.weekend);
    const list = [];
    const d = new Date(from);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - 1);
    while (d.getTime() < to + DAY) {
      const wd = d.getDay();
      const ranges = (wd === 0 || wd === 6) ? weekend : weekday;
      ranges.forEach(([s, e]) => list.push({
        s: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, s).getTime(),
        e: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, e).getTime()
      }));
      d.setDate(d.getDate() + 1);
    }
    list.sort((a, b) => a.s - b.s);
    const merged = [];
    list.forEach(w => {
      const last = merged[merged.length - 1];
      if (last && w.s <= last.e) last.e = Math.max(last.e, w.e);
      else merged.push({ s: w.s, e: w.e });
    });
    return merged;
  }

  function checkpoints(windows, now, end, extra) {
    const pts = [now].concat(extra || []);
    windows.forEach(w => {
      if (w.e <= now || w.s >= end) return;
      const last = w.e - LEAVE_EARLY;
      for (let t = w.s; t < last; t += CHECK_EVERY) pts.push(t);
      pts.push(Math.max(w.s, last));
    });
    return Array.from(new Set(pts.filter(t => t >= now && t < end))).sort((a, b) => a - b);
  }

  function windowAt(windows, t) {
    for (const w of windows) if (w.s <= t && t < w.e) return w;
    return null;
  }

  // 做 N 次成品，各中間材料要加工幾次（扣掉庫存和佇列中會產出的）
  function requiredCrafts(M, N, avail) {
    const Ns = asNs(M, N);
    const crafts = {};
    M.items.forEach(it => { crafts[it.name] = 0; });
    M.finals.forEach((f, i) => { crafts[f.name] = Ns[i]; });
    // 每條鏈的物品由低到高排，倒著算就會先算到用它的高階
    for (let i = M.items.length - 1; i >= 0; i--) {
      const it = M.items[i];
      if (M.finals.includes(it)) continue;
      let need = 0;
      M.items.forEach(c => { if (c.inputs[it.name]) need += crafts[c.name] * c.inputs[it.name]; });
      crafts[it.name] = Math.ceil(Math.max(0, need - (avail[it.name] || 0)) / it.yield);
    }
    return crafts;
  }

  function simulate(M, base, N, end) {
    const { now, periodStart, windows } = base;
    const Ns = asNs(M, N);
    const avail = Object.assign({}, base.inv);
    base.queue.forEach(q => { avail[q.item] = (avail[q.item] || 0) + M.byName[q.item].yield; });
    const target = requiredCrafts(M, Ns, avail);
    const stock = Object.assign({}, base.inv);
    const jobs = [];
    let prevEnd = null;
    base.queue.forEach(q => {
      const it = M.byName[q.item];
      const start = prevEnd === null ? q.end - it.dur : prevEnd;
      jobs.push({ item: q.item, start, end: q.end, existing: true, settled: false });
      prevEnd = q.end;
    });
    const done = {};
    M.items.forEach(it => { done[it.name] = 0; });
    const actions = [], rawUse = [];

    // 工作一件接一件，jobs 永遠照結束時間排好，所以只要看最後一件、用二分找
    const lastEnd = t => (jobs.length ? Math.max(t, jobs[jobs.length - 1].end) : t);
    const firstAfter = t => {
      let lo = 0, hi = jobs.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (jobs[mid].end > t) hi = mid; else lo = mid + 1; }
      return lo;
    };
    const pending = t => jobs.length - firstAfter(t);
    let settledUpTo = 0;
    const want = it => done[it.name] < target[it.name];
    const lowLeft = () => M.low.some(want);
    const chainLowLeft = c => c.low.some(want);
    const canCraft = it => Object.keys(it.inputs).every(k => !M.byName[k] || (stock[k] || 0) >= it.inputs[k]);
    // 有好幾種做法時，用背包裡現有的那種；都沒有就用預設的（要去採）
    const inputsFor = it => it.variants.find(v => Object.keys(v).every(k => (stock[k] || 0) >= v[k])) || it.inputs;

    function settle(t) {
      while (settledUpTo < jobs.length && jobs[settledUpTo].end <= t) {
        const j = jobs[settledUpTo++];
        j.settled = true;
        stock[j.item] = (stock[j.item] || 0) + M.byName[j.item].yield;
      }
    }

    function pickLow() {
      for (let i = M.low.length - 1; i >= 0; i--) {
        const it = M.low[i];
        if (want(it) && canCraft(it)) return it;
      }
      return null;
    }

    function choose(t) {
      const win = windowAt(windows, t);
      // 在線且時間夠：低階衝刺，人要守著
      if (lowLeft() && win && win.e - t >= SESSION_MIN_LEFT) return pickLow();
      // 要離開了：排長的。某條鏈的低階還沒做完時，那條鏈只排第一層高階，避免長時間卡住低階
      const cands = M.high.filter(it => !chainLowLeft(M.chains[it.chain]) || it === M.chains[it.chain].high[0]);
      for (const it of cands) {
        if (!want(it) || !canCraft(it)) continue;
        if (M.finals.includes(it) && lastEnd(t) + it.dur < periodStart) continue;  // 會算到上一週
        return it;
      }
      // 沒有長的可排，總比空轉好
      return lowLeft() ? pickLow() : null;
    }

    function act(t) {
      settle(t);
      while (pending(t) < M.slots) {
        const it = choose(t);
        if (!it) break;
        const inputs = inputsFor(it);
        Object.keys(inputs).forEach(k => {
          stock[k] = (stock[k] || 0) - inputs[k];
          if (!M.byName[k]) rawUse.push({ t, raw: k, qty: inputs[k] });
        });
        const start = lastEnd(t);
        const job = { item: it.name, start, end: start + it.dur, existing: false, settled: false };
        jobs.push(job);
        done[it.name]++;
        actions.push({ t, item: it.name, inputs, job });
      }
    }

    // 佇列還撐得到下一個回來時間就不叫你回來，等快空了再一次補滿
    function needVisit(k) {
      const cp = base.points[k];
      if (cp === now) return true;
      const win = windowAt(windows, cp);
      if (lowLeft() && win && win.e - cp >= SESSION_MIN_LEFT) return true;
      const next = k + 1 < base.points.length ? Math.min(base.points[k + 1], end) : end;
      return lastEnd(cp) < next;
    }

    let t = now;
    for (let k = 0; k < base.points.length; k++) {
      const cp = base.points[k];
      // 低階衝刺期間，人在線上就每做好一批接著排（週期最後一段也要算到）
      const until = Math.min(cp, end);
      while (lowLeft()) {
        let nx = null;
        for (let i = firstAfter(t); i < jobs.length && jobs[i].end < until; i++) {
          if (windowAt(windows, jobs[i].end)) { nx = jobs[i].end; break; }
        }
        if (nx === null) break;
        t = nx;
        act(t);
      }
      if (cp >= end) break;
      t = cp;
      if (needVisit(k)) act(t);
    }

    const finalNames = M.finals.map(f => f.name);
    const newFinals = jobs.filter(j => !j.existing && finalNames.includes(j.item));
    const ok = M.finals.every((f, i) => done[f.name] === Ns[i]) && newFinals.every(j => j.end >= periodStart && j.end < end);
    const lastFinalEnd = newFinals.length ? Math.max.apply(null, newFinals.map(j => j.end)) : null;

    const horizon = lastFinalEnd || lastEnd(now);
    const gaps = [];
    let cursor = now;
    jobs.slice().sort((a, b) => a.start - b.start).forEach(j => {
      if (j.start > cursor && cursor < horizon) gaps.push({ s: cursor, e: Math.min(j.start, horizon) });
      cursor = Math.max(cursor, j.end);
    });
    const idleMs = gaps.reduce((s, g) => s + (g.e - g.s), 0);

    return { N: Ns.reduce((a, b) => a + b, 0), Ns, ok, target, jobs, actions, rawUse, lastFinalEnd, gaps, idleMs };
  }

  function weekStart(t, reset) {
    const d = new Date(t);
    const back = (d.getDay() - reset.weekday + 7) % 7;
    const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, reset.hour, 0, 0, 0);
    if (s.getTime() > t) s.setDate(s.getDate() - 7);
    return s.getTime();
  }

  // 總共 k 次成品要怎麼分給各條鏈：split 是鏈的編號就只做那條；'both' 就輪流（多的那一次輪著給）
  function splits(M, k, split) {
    const n = M.chains.length;
    if (n === 1) return [[k]];
    if (split !== 'both') return [M.chains.map((c, i) => (i === +split ? k : 0))];
    const base = Math.floor(k / n), r = k % n;
    const out = [];
    for (let s = 0; s < (r ? n : 1); s++) out.push(M.chains.map((c, i) => base + ((i - s + n) % n < r ? 1 : 0)));
    return out;
  }

  // 佇列裡本來就有、會在這個週期內做好的成品（次數），每種成品分開算
  function queuedOf(M, best, periodStart, periodEnd) {
    const by = {};
    M.finals.forEach(f => {
      by[f.name] = best.jobs.filter(j => j.existing && j.item === f.name && j.end >= periodStart && j.end < periodEnd).length;
    });
    return by;
  }

  function plan(cfg, input) {
    const M = model(cfg);
    const split = input.split == null ? 'both' : input.split;
    const { now, periodStart, periodEnd } = input;
    const ext = periodEnd + 3 * DAY;
    const windows = buildWindows(input.schedule, now, ext);
    if (!windowAt(windows, now)) {
      windows.push({ s: now, e: now + NOW_WINDOW, synthetic: true });
      windows.sort((a, b) => a.s - b.s);
    }
    // 讓第一批成品剛好在週期開始後完成
    const extra = [];
    M.finals.forEach((f, i) => {
      if (split !== 'both' && i !== +split) return;
      const firstFinal = periodStart - f.dur + 5 * MIN;
      if (firstFinal > now && windowAt(windows, firstFinal)) extra.push(firstFinal);
    });
    const points = checkpoints(windows, now, ext, extra);

    const queue = (input.queue || []).filter(q => q.end > now && M.byName[q.item]);
    const base = { now, periodStart, inv: input.inv || {}, queue, windows, points };

    // 同一個總數有好幾種分法時，用第一個排得進去的
    const trySplits = (k, endAt) => {
      let first = null;
      for (const Ns of splits(M, k, split)) {
        const s = simulate(M, base, Ns, endAt);
        if (s.ok) return s;
        if (!first) first = s;
      }
      return first;
    };
    // 指定數量：照順序排完，看幾點做完（不限這週）
    if (input.fixed) {
      const best = simulate(M, base, asNs(M, input.fixed), periodEnd);
      return { M, best, more: null, shortfall: null, queuedFinals: 0, queuedBy: queuedOf(M, best, periodStart, periodEnd), windows, now, periodStart, periodEnd, fixed: true };
    }
    let best = simulate(M, base, M.chains.map(() => 0), periodEnd);
    const minDur = Math.min.apply(null, M.finals.map(f => f.dur));
    const upper = Math.floor((periodEnd - now) / minDur) + 1;
    let fails = 0, from = 1;
    if (upper > 400) {
      // 成品很快（低階）時可能要排上千次：先倍增、再二分，最後照原本的方式往上多試
      let lo = 0, hi = 1;
      while (hi <= upper) {
        const s = trySplits(hi, periodEnd);
        if (!s.ok) break;
        best = s; lo = hi; hi *= 2;
      }
      hi = Math.min(hi, upper + 1);
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        const s = trySplits(mid, periodEnd);
        if (s.ok) { best = s; lo = mid; } else hi = mid;
      }
      from = lo + 1;
    }
    for (let N = from; N <= upper; N++) {
      const s = trySplits(N, periodEnd);
      if (s.ok) { best = s; fails = 0; } else if (++fails >= 2) break;
    }
    const more = trySplits(best.N + 1, ext);
    const shortfall = more.ok && more.lastFinalEnd ? Math.max(0, more.lastFinalEnd - periodEnd + SEC) : null;
    const queuedBy = queuedOf(M, best, periodStart, periodEnd);
    const queuedFinals = Object.keys(queuedBy).reduce((a, k) => a + queuedBy[k], 0);

    return { M, best, more, shortfall, queuedFinals, queuedBy, windows, now, periodStart, periodEnd };
  }

  // 長期試算：設備完全不停工時，days 天內最多做幾次成品，以及要用掉多少原料
  function longRun(cfg, days, inv, split) {
    const M = model(cfg);
    const budget = days * DAY;
    const avail = Object.assign({}, inv || {});
    // 同一個總數有好幾種分法時，取最省時間的那種
    const cost = N => splits(M, N, split == null ? 'both' : split).map(Ns => {
      const crafts = requiredCrafts(M, Ns, avail);
      let time = 0;
      M.items.forEach(it => { time += crafts[it.name] * it.dur; });
      return { Ns, crafts, time };
    }).sort((a, b) => a.time - b.time)[0];
    let N = 0;
    while (cost(N + 1).time <= budget) N++;
    const { Ns, crafts, time } = cost(N);
    const raw = {};
    M.raws.forEach(r => { raw[r] = 0; });
    M.items.forEach(it => Object.keys(it.inputs).forEach(k => {
      if (!M.byName[k]) raw[k] += crafts[it.name] * it.inputs[k];
    }));
    const next = cost(N + 1).time - budget;
    return { M, N, Ns, crafts, time, budget, raw, nextShort: next };
  }

  // 一般配方（藥品、食材）：如果現有材料全部拿來做某一樣，最多能做幾次。
  // 中間材料（例如孢子）背包裡有就先用，不夠就在同一台設備先做出來。
  function recipeMax(recipes, inv) {
    const byName = {};
    recipes.forEach(r => { byName[r.name] = r; });
    // 先排出「用的人在前、被用的在後」的順序，需求才能一層層往下算
    const order = [], seen = {};
    const visit = r => {
      if (seen[r.name]) return;
      seen[r.name] = true;
      Object.keys(r.inputs).forEach(k => { if (byName[k]) visit(byName[k]); });
      order.unshift(r);
    };
    recipes.forEach(visit);

    // 做 n 次 target：每樣要加工幾次、原料要多少
    function need(target, n) {
      const req = {}, crafts = {}, raw = {};
      req[target.name] = 0;
      crafts[target.name] = n;
      order.forEach(r => {
        if (r !== target) {
          if (!req[r.name]) return;
          crafts[r.name] = Math.ceil(Math.max(0, req[r.name] - (inv[r.name] || 0)) / r.yield);
        }
        const c = crafts[r.name];
        if (!c) return;
        Object.keys(r.inputs).forEach(k => {
          if (byName[k] && byName[k] !== target) req[k] = (req[k] || 0) + c * r.inputs[k];
          else raw[k] = (raw[k] || 0) + c * r.inputs[k];
        });
      });
      return { crafts, raw };
    }
    const fits = (target, n) => {
      const { raw } = need(target, n);
      return Object.keys(raw).every(k => raw[k] <= (inv[k] || 0));
    };

    return recipes.map(r => {
      let lo = 0, hi = 1;
      while (fits(r, hi)) { lo = hi; hi *= 2; }
      while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (fits(r, mid)) lo = mid; else hi = mid; }
      const { crafts, raw } = need(r, lo);
      let time = 0;
      Object.keys(crafts).forEach(k => { time += crafts[k] * byName[k].time * SEC; });
      // 再多做一次會缺什麼
      const next = need(r, lo + 1).raw;
      const short = {};
      Object.keys(next).forEach(k => { if (next[k] > (inv[k] || 0)) short[k] = next[k] - (inv[k] || 0); });
      return { name: r.name, n: lo, units: lo * r.yield, time, crafts, raw, short };
    });
  }

  // 一台設備能做的所有東西（升階鏈攤平，或藥品、食材的配方）
  function facilityItems(f) {
    return f.chains ? [].concat.apply([], f.chains.map(c => c.items)).concat(f.extras || []) : f.recipes;
  }

  // 有沒有會員：資料裡的時間是有會員的時間，沒有會員就乘 memberFactor。直接改資料裡的 time（原本的記在 baseTime）
  function applyMember(data, member) {
    const k = member ? 1 : (data.shared.memberFactor || 2);
    data.facilities.forEach(f => facilityItems(f).forEach(it => {
      if (it.baseTime == null) it.baseTime = it.time;
      it.time = it.baseTime * k;
    }));
    return data;
  }

  // 從 CP_DATA 組出一台設備的設定。targets 是想做的東西（可以是任何一階）；
  // 每個目標連同它在這台設備要先做的材料，變成一條「鏈」，依做的順序排好。
  // 不給 targets 就是每條升階鏈的最高階。
  function targetConfig(data, id, targets) {
    const f = data.facilities.find(x => x.id === id);
    const all = facilityItems(f);
    const byName = {};
    all.forEach(it => { byName[it.name] = it; });
    if (!targets || !targets.length) targets = f.chains.map(c => c.final);
    const used = {};
    const chains = targets.map(name => {
      const level = {};
      const visit = n => {
        if (level[n] != null) return level[n];
        const it = byName[n];
        let lv = 0;
        [it.inputs].concat((it.alt || []).map(a => a.inputs)).forEach(v => Object.keys(v).forEach(k => {
          if (byName[k]) lv = Math.max(lv, visit(k) + 1);
        }));
        return (level[n] = lv);
      };
      visit(name);
      // 先做的排前面；同一層照原本表上的順序
      const items = all.filter(it => level[it.name] != null && !used[it.name])
        .sort((a, b) => level[a.name] - level[b.name] || all.indexOf(a) - all.indexOf(b));
      items.forEach(it => { used[it.name] = true; });
      return { final: name, items };
    });
    const items = [].concat.apply([], chains.map(c => c.items));
    const others = all.filter(it => !used[it.name]);
    return Object.assign({}, data.shared, { id: f.id, facility: f.name, chains, final: chains[0].final, items, others });
  }
  const facilityConfig = (data, id) => targetConfig(data, id);

  // 製作清單：picks＝[{ recipe, n }]（recipe 是 CP_CRAFT 的一筆）。算出：
  //  direct：成品直接要的材料（要多少、背包有多少）
  //  crafts：材料不夠、要先製作的中間成品（例如恢復藥水、釘子）→ 次數
  //  procs：要先加工的（照加工設備分）→ 次數、時間（用 data 裡目前的時間，會員已經算進去）
  //  gather：最後還缺、要去採或買的原料
  // 背包裡的東西先給成品直接用，剩下的再給中間材料用。
  function craftPlan(data, craft, picks, inv) {
    const proc = {};
    data.facilities.forEach(f => facilityItems(f).forEach(it => { if (!proc[it.name]) proc[it.name] = { f, it }; }));
    const made = {};
    craft.cats.forEach(c => c.subs.forEach(s => s.items.forEach(r => {
      if (!made[r.item] || (made[r.item].note && !r.note)) made[r.item] = r;   // 有好幾種做法時用一般的那種
    })));
    const avail = Object.assign({}, inv || {});
    const direct = {}, crafts = {}, procs = {}, gather = {};
    picks.forEach(({ recipe, n }) => Object.keys(recipe.mats).forEach(k => { direct[k] = (direct[k] || 0) + recipe.mats[k] * n; }));
    const take = (k, q) => { const u = Math.min(avail[k] || 0, q); avail[k] = (avail[k] || 0) - u; return q - u; };
    const short = {};
    Object.keys(direct).forEach(k => { const s = take(k, direct[k]); if (s > 0) short[k] = s; });
    // 拆開來：做中間成品時，它自己的材料也先從背包拿
    function resolve(k, q, depth) {
      if (q <= 0) return;
      if (depth > 20) { gather[k] = (gather[k] || 0) + q; return; }
      const r = made[k];
      if (r) {
        const y = r.yield || 1, times = Math.ceil(q / y);
        crafts[k] = (crafts[k] || 0) + times;
        avail[k] = (avail[k] || 0) + times * y - q;   // 多做出來的留著
        Object.keys(r.mats).forEach(m => resolve(m, take(m, r.mats[m] * times), depth + 1));
        return;
      }
      const p = proc[k];
      if (p) {
        const y = p.it.yield, times = Math.ceil(q / y);
        const fid = p.f.id;
        if (!procs[fid]) procs[fid] = { facility: p.f.name, items: {}, time: 0 };
        procs[fid].items[k] = (procs[fid].items[k] || 0) + times;
        procs[fid].time += times * p.it.time * SEC;
        avail[k] = (avail[k] || 0) + times * y - q;
        Object.keys(p.it.inputs).forEach(m => resolve(m, take(m, p.it.inputs[m] * times), depth + 1));
        return;
      }
      gather[k] = (gather[k] || 0) + q;
    }
    Object.keys(short).forEach(k => resolve(k, short[k], 0));
    return { direct, short, crafts, procs, gather };
  }

  root.CPEngine = { craftPlan, plan, longRun, model, facilityConfig, targetConfig, facilityItems, applyMember, recipeMax, parseRanges, buildWindows, requiredCrafts, weekStart, windowAt, SEC, MIN, HOUR, DAY };
})(typeof window !== 'undefined' ? window : globalThis);
