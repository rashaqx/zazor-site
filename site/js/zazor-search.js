/* Zazor — поиск по каталогу. Работает в браузере, без сервера и платных сервисов.
   Основа: MiniSearch (MIT, github.com/lucaong/minisearch) + свои правила:
   номера деталей, раскладка клавиатуры, транслит, годы, сторона, простые окончания. */
(function (root) {
  'use strict';

  // ---------- нормализация ----------
  const nrm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[ьъ]/g, '');
  const compact = (s) => nrm(s).replace(/[^a-z0-9а-я]/g, '');
  const isCyr = (w) => /^[а-я]+$/.test(w);
  const isLat = (w) => /^[a-z]+$/.test(w);

  // Окончания: "левая/левую/левый" -> "лев", "фары/фару" -> "фар"
  const ENDS = ['ями', 'ами', 'ого', 'его', 'ому', 'ему', 'ая', 'яя', 'ый', 'ий', 'ой', 'ое', 'ее', 'ую', 'юю', 'ые', 'ие', 'ым', 'им', 'ом', 'ем', 'ах', 'ях', 'ов', 'ев', 'а', 'я', 'ы', 'и', 'у', 'ю', 'е', 'о'];
  function stem1(w) {
    if (!isCyr(w) || w.length < 4) return w;
    for (const e of ENDS) if (w.endsWith(e) && w.length - e.length >= 3) return w.slice(0, -e.length);
    return w;
  }
  // повторяем, пока слово меняется: основа слова должна давать саму себя ("эмблема" -> "эмбл")
  function stem(w) { let p; do { p = w; w = stem1(w); } while (w !== p); return w; }

  // Раскладка: "rfgjn" -> "капот", "ащкв" -> "ford"
  const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
  const RU = 'йцукенгшщзхъфывапролджэячсмитьбюё';
  const swapLayout = (s) => [...s].map((c) => { let i = EN.indexOf(c); if (i >= 0) return RU[i]; i = RU.indexOf(c); return i >= 0 ? EN[i] : c; }).join('');

  // Латиница -> кириллица: "fara levaya" -> "фара левая"
  const TR = [['shch', 'щ'], ['sch', 'щ'], ['zh', 'ж'], ['kh', 'х'], ['ts', 'ц'], ['ch', 'ч'], ['sh', 'ш'], ['ya', 'я'], ['ja', 'я'], ['yu', 'ю'], ['ju', 'ю'], ['yo', 'е'], ['ye', 'е'],
    ['a', 'а'], ['b', 'б'], ['v', 'в'], ['g', 'г'], ['d', 'д'], ['e', 'е'], ['z', 'з'], ['i', 'и'], ['y', 'ы'], ['j', 'й'], ['k', 'к'], ['l', 'л'], ['m', 'м'], ['n', 'н'], ['o', 'о'], ['p', 'п'], ['r', 'р'], ['s', 'с'], ['t', 'т'], ['u', 'у'], ['f', 'ф'], ['h', 'х'], ['c', 'к'], ['w', 'в'], ['x', 'кс'], ['q', 'к']];
  function lat2cyr(w) { let out = ''; let i = 0; outer: while (i < w.length) { for (const [a, b] of TR) if (w.startsWith(a, i)) { out += b; i += a.length; continue outer; } out += w[i++]; } return out; }

  const SIDE_WORDS = { L: ['лев', 'left', 'lh', 'водительская'], R: ['прав', 'right', 'rh', 'пассажирская'] };
  const STOP = new Set(['минск', 'бу', 'желательно', 'подешевле', 'дешевле', 'новую', 'на', 'для', 'год', 'года', 'г', 'гв', 'нужен', 'нужна', 'нужно', 'нужны', 'и', 'с', 'в', 'мне', 'есть', 'ли', 'цена', 'купить', 'сколько', 'стоит', 'новый', 'новая', 'новое', 'аналог', 'usa', 'сша', 'америка', 'американец', 'from', 'for', 'деталь', 'детали', 'деталей', 'запчасть', 'запчасти', 'запчастей', 'автозапчасть', 'автозапчасти', 'автозапчастей']);
  for (const w of [...STOP]) STOP.add(nrm(w));

  const tokenize = (s) => nrm(s).split(/[^a-z0-9а-я]+/).filter(Boolean);
  // "rav 4" -> "rav4", "рав 4" -> "рав4"
  function glue(toks) { const out = []; for (const t of toks) { if (/^\d$/.test(t) && out.length && /[a-zа-я]$/.test(out[out.length - 1])) out[out.length - 1] += t; else out.push(t); } return out; }

  function create(DB, MiniSearch) {
    const items = DB.items;
    const byId = new Map(items.map((i) => [i.id, i]));
    const codesOf = (i) => [i.code].concat(i.oem || [], i.partslink || []).map(compact);

    const docs = items.map((i) => {
      const car = DB.cars[i.car] || { aliases: [] };
      return {
        id: i.id,
        kind: [(DB.kinds[i.kind] || []).join(' '), i.kind, i.name].join(' '),
        car: [i.car, car.aliases.join(' ')].join(' '),
        extra: (i.tags || []).join(' ')
      };
    });
    const ms = new MiniSearch({
      fields: ['kind', 'car', 'extra'],
      tokenize: (s) => glue(tokenize(s)),
      processTerm: (t) => { if (STOP.has(t)) return null; const s = stem(t); return [...SIDE_WORDS.L, ...SIDE_WORDS.R].includes(s) ? null : s; },
      searchOptions: { boost: { car: 1.5, kind: 1.2 } }
    });
    ms.addAll(docs);
    const vocab = new Set(); docs.forEach((d) => ['kind', 'car', 'extra'].forEach((f) => glue(tokenize(d[f])).forEach((t) => vocab.add(stem(t)))));
    const raw = new Set(); docs.forEach((d) => ['kind', 'car', 'extra'].forEach((f) => glue(tokenize(d[f])).forEach((t) => raw.add(t))));

    const fuzzOf = (t) => (t.length >= 7 ? 2 : t.length >= 4 ? 1 : 0);
    const hits = (term, mode) => ms.search(term, mode === 'exact' ? { prefix: false, fuzzy: false } : mode === 'prefix' ? { prefix: (x) => x.length >= 2, fuzzy: false } : { prefix: (x) => x.length >= 3, fuzzy: fuzzOf }).length;

    // слово -> как мы его поняли
    function resolve(tok) {
      const variants = [['как есть', tok]];
      const sw = swapLayout(tok); if (sw !== tok) variants.push(['раскладка', sw]);
      if (isLat(tok)) variants.push(['транслит', lat2cyr(tok)]);
      for (const mode of ['exact', 'prefix', 'fuzzy']) {
        for (const [how, v] of variants) {
          const s = stem(nrm(v));
          for (const side of ['L', 'R']) if (mode !== 'fuzzy' && SIDE_WORDS[side].includes(s)) return { side, how, term: v };
          if (STOP.has(nrm(v))) return { stop: true };
          if (hits(s, mode)) return { term: s, how: how + (mode === 'fuzzy' ? ' + опечатка' : ''), shown: v };
        }
      }
      // слово из 3 букв с пропущенной буквой: "фра" -> "фара" (только если вариант один)
      if (tok.length === 3 && isCyr(tok)) {
        const c = new Set([...raw].filter((w) => w.length === 4 && lev(w, tok) === 1).map(stem));
        if (c.size === 1) { const t = [...c][0]; return { term: t, how: 'опечатка', shown: [...raw].find((w) => stem(w) === t) }; }
      }
      return null;
    }

    function codeSearch(q) {
      const qc = compact(q);
      if (qc.length < 5 || !/\d/.test(qc)) return null;
      const exact = items.filter((i) => codesOf(i).includes(qc));
      if (exact.length) return { items: exact, how: 'номер точно' };
      if (qc.length >= 6) { const pre = items.filter((i) => codesOf(i).some((c) => c.startsWith(qc))); if (pre.length) return { items: pre, how: 'начало номера' }; }
      if (qc.length >= 8) { const fz = items.filter((i) => codesOf(i).some((c) => lev(c, qc) <= 1)); if (fz.length) return { items: fz, how: 'номер с одной ошибкой' }; }
      return null;
    }

    function search(q) {
      const a = search1(q);
      // вся фраза набрана в другой раскладке ("rfgjn am.;y" -> "капот фьюжн")
      if (/[a-z]/i.test(q) && !/[а-яё]/i.test(q) && a.info.mode !== 'code') {
        const b = search1(swapLayout(nrm(q)));
        const cost = (x) => x.info.unknown.length * 10 - x.info.understood.length * 2 + x.info.understood.filter((u) => u.includes('опечатка')).length;
        if (cost(b) < cost(a)) { b.info.understood.unshift('вся фраза в другой раскладке'); return b; }
      }
      return a;
    }
    function search1(q) {
      const info = { q, understood: [], unknown: [], year: null, side: null, mode: 'text', note: '' };
      if (!String(q).trim()) return { items: [], info };
      // 1. номер детали целиком
      const c = codeSearch(q);
      if (c) { info.mode = 'code'; info.understood.push(c.how); return { items: c.items, info }; }
      let toks = tokenize(q).filter((t) => !STOP.has(t));
      // номер, разбитый пробелами/дефисами внутри фразы: "фара ... HS7Z-13008-H"
      for (let n = 4; n >= 2; n--) for (let k = 0; k + n <= toks.length; k++) {
        const w = toks.slice(k, k + n).join('');
        if (/\d/.test(w) && /[a-z]/.test(w) && w.length >= 8) { const ex = items.filter((i) => codesOf(i).includes(w)); if (ex.length) { info.mode = 'code'; info.understood.push('номер внутри фразы: ' + toks.slice(k, k + n).join('-').toUpperCase()); return { items: ex, info }; } }
      }
      // "rav 4" -> "rav4", "cx-5" -> "cx5", "cr v" -> "crv", если такое слово есть в словаре
      toks = toks.reduce((out, t) => { const prev = out[out.length - 1]; if (t.length <= 2 && prev && vocab.has(stem(prev + t))) out[out.length - 1] = prev + t; else out.push(t); return out; }, []);
      toks = toks.filter((t) => t.length > 1 || /\d/.test(t));
      // 2. отдельные токены-номера внутри фразы
      const codeToks = toks.filter((t) => /\d/.test(t) && /[a-zа-я]/.test(t) && t.length >= 5 || /^\d{5,}$/.test(t));
      for (const t of codeToks) { const cc = codeSearch(t); if (cc) { info.mode = 'code'; info.understood.push(cc.how + ': ' + t); return { items: cc.items, info }; } }
      if (codeToks.length && codeToks.length === toks.length) { info.mode = 'code-miss'; info.note = 'Такого номера нет в каталоге'; return { items: [], info }; }
      // 3. год и сторона
      const terms = [], years = [];
      for (const t of toks) {
        let m = t.match(/^(19[89]\d|20[0-4]\d)(г|гв)?$/); if (m) { years.push(+m[1]); continue; }
        m = t.match(/^(0[5-9]|[1-3]\d)(г|гв)?$/); if (m) { years.push(2000 + +m[1]); continue; }
        if (codeToks.includes(t)) { info.unknown.push(t); continue; }
        const r = resolve(t);
        if (!r) { if (t.length > 2 || /\d/.test(t)) info.unknown.push(t); continue; }
        if (r.stop) continue;
        if (r.side) { info.side = r.side; info.understood.push((r.side === 'L' ? 'левая' : 'правая') + (r.how !== 'как есть' ? ' (' + r.how + ')' : '')); continue; }
        terms.push(r.term); info.understood.push(r.shown + (r.how !== 'как есть' ? ' (' + r.how + ')' : ''));
      }
      if (years.length) { info.year = [Math.min(...years), Math.max(...years)]; info.understood.push(info.year[0] === info.year[1] ? info.year[0] + ' год' : 'годы ' + info.year.join('–')); }
      const pass = (i) => (!info.year || (info.year[1] >= i.from && info.year[0] <= i.to)) && (!info.side || !i.side || i.side === info.side);
      const opts = { prefix: (x) => x.length >= 3 && !vocab.has(x), fuzzy: (x) => (vocab.has(x) ? false : fuzzOf(x)) };
      let res;
      if (!terms.length) res = info.year || info.side ? items.filter(pass) : [];
      else {
        res = ms.search({ combineWith: 'AND', queries: terms }, opts).map((r) => byId.get(r.id)).filter(pass);
        if (!res.length) {
          const or = ms.search({ combineWith: 'OR', queries: terms }, opts).map((r) => byId.get(r.id)).filter(pass);
          if (or.length) { info.mode = 'partial'; info.note = 'Точного совпадения нет, показываю похожее'; res = or.slice(0, 12); }
        }
      }
      if (res.length && info.unknown.length && info.mode !== 'partial') { info.mode = 'partial'; info.note = 'Не нашёл слово «' + info.unknown.join(', ') + '», показываю по остальным'; }
      if (!res.length && !info.note) info.note = info.unknown.length && !terms.length ? 'Не понял запрос' : 'Ничего не найдено';
      return { items: res, info };
    }
    return { search, _debug: { stem, swapLayout, lat2cyr, compact, vocab } };
  }

  function lev(a, b) { const m = a.length, n = b.length; if (Math.abs(m - n) > 2) return 9; let p = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; }

  const api = { create };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ZazorSearch = api;
})(typeof self !== 'undefined' ? self : this);
