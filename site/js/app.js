/* Zazor — логика сайта: каталог, поиск, фильтры, карточка, заявка.
   Каталог берётся из data/catalog.json. Отправка заявки — в js/send.js. */
{
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d, ses) { try { const v = (ses ? sessionStorage : localStorage).getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v, ses) { try { (ses ? sessionStorage : localStorage).setItem(k, JSON.stringify(v)); } catch (e) {} }
  };

  // Значки марок лежат в logo/brands/. Чтобы добавить или заменить значок, достаточно этого списка и файла
  const BRAND_ICONS = ['chevrolet', 'ford', 'mazda', 'honda', 'nissan', 'hyundai'];
  // Единственное место, где собирается значок. Нет значка: пустая строка
  const brandIcon = (name) => BRAND_ICONS.indexOf(String(name).toLowerCase()) < 0 ? '' : '<img class="bi" src="/logo/brands/' + String(name).toLowerCase() + '.svg" alt="" width="24" height="24">';
  // Текст со значком перед названием марки; значок и название не разрываются переносом
  const BRAND_RE = new RegExp('\\b(' + BRAND_ICONS.join('|') + ')\\b', 'gi');
  const withBrand = (text) => esc(text).replace(BRAND_RE, (name) => '<span class="nw">' + brandIcon(name) + name + '</span>');

  // Картинки-схемы запчастей (пока нет фото)
  const ICON = {
    'Фара': '<path d="M6 32C6 16 20 8 40 8l18 2-4 22z"/><circle cx="24" cy="20" r="6"/><path d="M36 16h14M36 22h12"/>',
    'Капот': '<path d="M8 32 16 8h32l8 24z"/><path d="M32 8v24M22 14h20"/>',
    'Бампер': '<path d="M4 14q28-8 56 0l-2 16q-26 6-52 0z"/><rect x="22" y="18" width="20" height="7" rx="2"/>',
    'Крыло': '<path d="M6 32V16q4-8 24-8l26 2 2 22H44q0-12-12-12T20 32z"/>',
    'Решётка': '<rect x="8" y="8" width="48" height="24" rx="6"/><path d="M12 15h40M12 20h40M12 25h40"/>',
    'Охлаждение': '<rect x="8" y="6" width="48" height="28" rx="3"/><path d="M16 6v28M24 6v28M32 6v28M40 6v28M48 6v28"/>',
    'Прочее': '<rect x="14" y="8" width="36" height="26" rx="5"/><path d="M24 8V4h16v4M22 18h20M22 24h14"/>',
    'Телевизор': '<rect x="6" y="6" width="52" height="28" rx="3"/><rect x="18" y="12" width="28" height="16" rx="2"/><path d="M6 20h6M52 20h6"/>'
  };
  const icon = (k) => '<svg viewBox="0 0 64 40" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICON[k] || ICON['Капот']) + '</svg>';

  const KIND_LIST = [['Фара', 'Фары'], ['Капот', 'Капоты'], ['Бампер', 'Бамперы'], ['Крыло', 'Крылья'], ['Решётка', 'Решётки'], ['Телевизор', 'Телевизоры'], ['Охлаждение', 'Охлаждение'], ['Прочее', 'Прочее']];
  // На главной сначала эти виды и в этом порядке, затем остальные
  const MAIN_KINDS = ['Капот', 'Бампер', 'Крыло', 'Фара'];
  const SPEED = { today: 0, '7-10': 1, '14-20': 2 };

  let DB = null;
  const st = Object.assign({ q: '', market: 'US', car: '', year: '', kind: '', side: '', today: false, sort: 'rel' }, store.get('zz-search', {}, true));
  if (['rel', 'cheap', 'dear'].indexOf(st.sort) < 0) st.sort = 'rel';
  st.market = 'US';
  let cart = store.get('zz-cart', []);
  let qty = 'one';
  let backTo = 'search';
  let searchScroll = 0;
  let lastSent = null;
  // Машина покупателя: хранится отдельно от поиска и остаётся после закрытия вкладки
  let my = store.get('zz-car', null);
  const carText = (car, year) => car + (year ? ' ' + year : '');
  let askCar = ''; // машина для поля заявки, когда её открывают из пустого результата или карточки
  function setMy(car, year) {
    my = car ? { car: car, year: year || '' } : null;
    store.set('zz-car', my);
    renderMy();
  }
  function renderMy() {
    $('mycar').hidden = !my || cur === 'sent';
    $('mycarName').innerHTML = my ? withBrand(carText(my.car, my.year)) : '';
  }

  const nrm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е');
  const cmp = (s) => nrm(s).replace(/[^a-z0-9а-я]/g, '');
  const byId = (id) => DB.items.find((i) => i.id === +id);
  const mk = (m) => DB.markets[m] || m;
  const fit = (i) => i.from + '–' + i.to + ' г.';
  const title = (i) => i.name + ' ' + i.car;
  function filt(i, skipMarket) {
    if (!skipMarket && i.market !== st.market) return false;
    if (st.car && i.car !== st.car) return false;
    if (st.year && !(+st.year >= i.from && +st.year <= i.to)) return false;
    if (st.kind && i.kind !== st.kind) return false;
    if (st.side && i.side && i.side !== st.side) return false;
    if (st.today && i.stock !== 'today') return false;
    return true;
  }
  // Поиск: движок в js/zazor-search.js (MiniSearch + словарь, раскладка, транслит, опечатки, номера)
  let ZS = null;
  function find() {
    const q = st.q.trim();
    let res, exact = false, info = null;
    if (!q) res = DB.items.filter((i) => filt(i));
    else {
      if (!ZS) ZS = ZazorSearch.create(DB, MiniSearch);
      const r = ZS.search(q); info = r.info;
      if (info.mode === 'code-miss') return { res: [], exact: false, unknown: [], other: 0, numMiss: true, info };
      const missWords = info.unknown.filter((t) => /^[a-zа-я]{3,}$/.test(t));
      if (missWords.length) return { res: [], exact: false, unknown: [], other: 0, missWords, info };
      if (info.mode === 'partial') return { res: [], exact: false, unknown: [], other: 0, noCombo: true, info };
      exact = info.mode === 'code';
      res = r.items.filter((i) => filt(i));
    }
    if (st.sort === 'cheap') res = res.slice().sort((a, b) => a.price - b.price);
    if (st.sort === 'dear') res = res.slice().sort((a, b) => b.price - a.price);
    return { res, exact, unknown: info ? info.unknown.filter((t) => !/^[a-zа-я]{3,}$/.test(t)) : [], other: 0, info };
  }


  // ---------- общие куски ----------
  function save() { store.set('zz-search', st, true); store.set('zz-cart', cart); }
  function cardHTML(i) {
    const today = i.stock === 'today';
    return '<a class="item" href="' + toUrl('p-' + i.id) + '"><span class="pic">' + icon(i.kind) + '</span><span style="flex:1"><span class="t">' + withBrand(title(i)) +
      '</span><span class="f" style="display:block">' + esc(fit(i)) + '</span><span class="pr"><b>' + i.price + ' BYN</b><span class="eta' + (today ? ' today' : '') + '">' +
      esc(DB.stock_labels[i.stock]) + '</span></span><span class="f" style="display:block">' + (i.pair_price ? 'За одну · есть пара' : 'За штуку') + ' · код ' + esc(i.code) + '</span></span></a>';
  }
  function renderMarket() {
    document.querySelectorAll('[data-market]').forEach((box) => {
      box.innerHTML = Object.keys(DB.markets).map((m) => '<button type="button" data-m="' + m + '" aria-pressed="' + (st.market === m) + '">' + esc(DB.markets[m]) + '</button>').join('');
    });
  }
  function carOptions(sel, withAny) {
    const cars = Object.keys(DB.cars).filter((c) => DB.cars[c].market === st.market).sort();
    sel.innerHTML = (withAny ? '<option value="">Любая машина</option>' : '<option value="">Выберите модель</option>') + cars.map((c) => '<option' + (c === st.car ? ' selected' : '') + '>' + esc(c) + '</option>').join('');
  }
  function yearOptions(sel, car, cur) {
    const ys = car && DB.cars[car] ? DB.cars[car].years : [2015, 2024];
    let h = '<option value="">Любой год</option>';
    for (let y = ys[1]; y >= ys[0]; y--) h += '<option' + (String(y) === String(cur) ? ' selected' : '') + '>' + y + '</option>';
    sel.innerHTML = h;
  }
  function cartCount() { $('cartLink').innerHTML = '<span class="full">Оставить заявку</span><span class="short">Заявка</span>' + (cart.length ? '<span class="cnt">' + cart.length + '</span>' : '');
    document.querySelectorAll('[data-nav]').forEach((a) => { if (a.dataset.nav === cur || (a.dataset.nav === 'catalog' && cur === 'search')) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }); }

  // ---------- каталог: марки → модели → разделы ----------
  const slug = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  // ---------- адреса страниц ----------
  // На zazor.by (и локально) адреса обычные: /katalog, /zapchast/zz-1001. В предпросмотре — через #.
  const PATHS = /^https?:$/.test(location.protocol) && /(^|\.)zazor\.by$|^localhost$|^127\.0\.0\.1$/.test(location.hostname);
  const KIND_BY_SLUG = () => Object.keys(KIND_SLUG).reduce((o, k) => (o[KIND_SLUG[k]] = k, o), {});
  const STATIC = { home: '/', search: '/poisk', catalog: '/katalog', zayavka: '/zayavka', sent: '/zayavka/otpravlena', b2b: '/optom', privacy: '/politika', consent: '/soglasie', about: '/o-kompanii' };
  function keyToPath(k) {
    if (STATIC[k]) return STATIC[k];
    if (k.startsWith('b-')) return '/katalog/' + k.slice(2);
    if (k.startsWith('m-')) {
      const parts = k.slice(2).split('--'); const car = carBySlug(parts[0]);
      const bs = car ? slug(brandOf(car)) : parts[0].split('-')[0];
      return '/katalog/' + bs + '/' + parts[0].slice(bs.length + 1) + (parts[1] ? '/' + parts[1] : '');
    }
    if (k.startsWith('p-')) { const i = DB && byId(k.slice(2)); return '/zapchast/' + (i ? i.code.toLowerCase() : k.slice(2)); }
    return '/';
  }
  function pathToKey(p) {
    p = decodeURIComponent(p).toLowerCase().replace(/\/index\.html$/, '/').replace(/\/+$/, '') || '/';
    for (const k in STATIC) if (STATIC[k] === p) return k;
    let m = p.match(/^\/katalog\/([a-z0-9-]+)$/); if (m) return 'b-' + m[1];
    m = p.match(/^\/katalog\/([a-z0-9-]+)\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?$/); if (m) return 'm-' + m[1] + '-' + m[2] + (m[3] ? '--' + m[3] : '');
    m = p.match(/^\/zapchast\/([a-z0-9-]+)$/); if (m) { const i = DB && DB.items.find((x) => x.code.toLowerCase() === m[1]); return i ? 'p-' + i.id : 'home'; }
    return null;
  }
  const toUrl = (k) => PATHS ? keyToPath(k) : '#' + k;
  function curKey() {
    if (!PATHS) return location.hash.slice(1) || 'home';
    return pathToKey(location.pathname) || 'home';
  }
  function go(k, replace) {
    if (!PATHS) { if (replace) location.replace('#' + k); else location.hash = '#' + k; return; }
    const u = keyToPath(k);
    if (u !== location.pathname || location.search || location.hash) history[replace ? 'replaceState' : 'pushState'](null, '', u);
    route();
  }
  // Ссылки в разметке написаны как /katalog и т.п.; в предпросмотре превращаем их в #
  function fixLinks(root) {
    (root || document).querySelectorAll('a[href^="/"]').forEach((a) => { const k = pathToKey(a.getAttribute('href')); if (k) a.setAttribute('href', toUrl(k)); });
  }
  const TITLES = { home: 'Zazor: кузовные автозапчасти и оптика в Минске', search: 'Поиск запчастей · Zazor', catalog: 'Каталог запчастей · Zazor', zayavka: 'Оставить заявку · Zazor', sent: 'Заявка отправлена · Zazor', b2b: 'Опт и Россия · Zazor', privacy: 'Политика обработки персональных данных · Zazor', consent: 'Согласие на обработку персональных данных · Zazor', about: 'О компании · Zazor' };
  function setMeta(v, h) {
    let t = TITLES[v] || TITLES.home;
    if (v === 'product') { const i = byId(h.slice(2)); if (i) t = title(i) + ' ' + i.from + '–' + i.to + ' купить в Минске · Zazor'; }
    if (v === 'catalog' && h.startsWith('b-')) { const b = brandBySlug(h.slice(2)); if (b) t = 'Запчасти ' + b + ' · Zazor'; }
    if (v === 'catalog' && h.startsWith('m-')) { const [c, ks] = h.slice(2).split('--'); const car = carBySlug(c); const kind = ks && KIND_BY_SLUG()[ks]; if (car) t = (kind ? KIND_NAME[kind] : 'Запчасти') + ' ' + car + ' · Zazor'; }
    document.title = t;
    if (PATHS) { let l = document.querySelector('link[rel=canonical]'); if (!l) { l = document.createElement('link'); l.rel = 'canonical'; document.head.appendChild(l); } l.href = location.origin + keyToPath(h); }
  }
  const KIND_SLUG = { 'Фара': 'fary', 'Капот': 'kapoty', 'Бампер': 'bampery', 'Крыло': 'krylya', 'Решётка': 'reshetki', 'Телевизор': 'televizory', 'Охлаждение': 'ohlazhdenie', 'Прочее': 'prochee' };
  const KIND_NAME = { 'Фара': 'Фары', 'Капот': 'Капоты', 'Бампер': 'Бамперы', 'Крыло': 'Крылья', 'Решётка': 'Решётки радиатора', 'Телевизор': 'Телевизоры', 'Охлаждение': 'Охлаждение', 'Прочее': 'Прочее' };
  const brandOf = (car) => car.split(' ')[0];
  const modelOf = (car) => car.split(' ').slice(1).join(' ');
  const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return n + ' ' + (m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c); };
  const ARROW = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
  const cst = { car: '', year: '', side: '', today: false, sort: 'rel' };
  function brands() {
    const m = {};
    DB.items.forEach((i) => { const b = brandOf(i.car); (m[b] = m[b] || { name: b, n: 0, cars: new Set() }).n++; m[b].cars.add(i.car); });
    return Object.values(m).sort((a, b) => b.n - a.n);
  }
  function carsOf(brand) {
    const m = {};
    DB.items.filter((i) => brandOf(i.car) === brand).forEach((i) => { (m[i.car] = m[i.car] || { car: i.car, n: 0, from: 9999, to: 0 }).n++; m[i.car].from = Math.min(m[i.car].from, i.from); m[i.car].to = Math.max(m[i.car].to, i.to); });
    return Object.values(m).sort((a, b) => b.n - a.n);
  }
  const carBySlug = (x) => Object.keys(DB.cars).find((c) => slug(c) === x);
  const brandBySlug = (x) => brands().map((b) => b.name).find((b) => slug(b) === x);
  const crumbs = (list) => list.map((c, k) => k === list.length - 1 ? '<span aria-current="page">' + withBrand(c[0]) + '</span>' : '<a href="' + c[1] + '">' + withBrand(c[0]) + '</a><i>›</i>').join('');
  function showCatalog(h) {
    $('catQ').value = '';
    $('catList').hidden = true; $('catSecs').innerHTML = ''; $('catTiles').innerHTML = '';
    if (h.startsWith('b-')) {
      const b = brandBySlug(h.slice(2));
      if (!b) { go('catalog', true); return; }
      $('crumbs').innerHTML = crumbs([['Каталог', toUrl('catalog')], [b]]);
      $('catH').innerHTML = withBrand(b);
      $('catSub').textContent = 'Выберите модель';
      $('catTiles').innerHTML = carsOf(b).map((c) => '<a class="tile" href="' + toUrl('m-' + slug(c.car)) + '"><span><b>' + esc(modelOf(c.car)) + '</b><small><span class="nw">' + c.from + '–' + c.to + '<i class="dot"> ·</i></span> <span class="nw">' + plural(c.n, 'запчасть', 'запчасти', 'запчастей') + '</span></small></span>' + ARROW + '</a>').join('');
      return;
    }
    if (h.startsWith('m-')) {
      const parts = h.slice(2).split('--');
      const car = carBySlug(parts[0]);
      if (!car) { go('catalog', true); return; }
      const kind = Object.keys(KIND_SLUG).find((k) => KIND_SLUG[k] === parts[1]) || '';
      if (cst.car !== car) Object.assign(cst, { car: car, year: '', side: '', today: false, sort: 'rel' });
      const all = DB.items.filter((i) => i.car === car);
      const b = brandOf(car);
      const cr = [['Каталог', toUrl('catalog')], [b, toUrl('b-' + slug(b))], [modelOf(car), toUrl('m-' + slug(car))]];
      if (kind) cr.push([KIND_NAME[kind]]); else cr[2] = [modelOf(car)];
      $('crumbs').innerHTML = crumbs(cr);
      $('catH').innerHTML = withBrand(kind ? KIND_NAME[kind] + ' для ' + car : car);
      const ys = [Math.min.apply(null, all.map((i) => i.from)), Math.max.apply(null, all.map((i) => i.to))];
      $('catSub').textContent = ys[0] + '–' + ys[1] + ' · ' + plural(all.length, 'запчасть', 'запчасти', 'запчастей') + ' в каталоге';
      const kinds = KIND_LIST.map((k) => k[0]).filter((k) => all.some((i) => i.kind === k));
      $('catSecs').innerHTML = '<a class="chip" href="' + toUrl('m-' + slug(car)) + '"' + (kind ? '' : ' aria-current="page"') + '>Все запчасти <small>' + all.length + '</small></a>' +
        kinds.map((k) => '<a class="chip" href="' + toUrl('m-' + slug(car) + '--' + KIND_SLUG[k]) + '"' + (k === kind ? ' aria-current="page"' : '') + '>' + esc(KIND_NAME[k]) + ' <small>' + all.filter((i) => i.kind === k).length + '</small></a>').join('');
      let yh = '<option value="">Любой год</option>';
      for (let y = ys[1]; y >= ys[0]; y--) yh += '<option' + (String(y) === String(cst.year) ? ' selected' : '') + '>' + y + '</option>';
      $('cYear').innerHTML = yh;
      $('cSide').value = cst.side || ''; $('cToday').checked = !!cst.today;
      $('cSort').value = cst.sort;
      $('cSide').hidden = !all.some((i) => i.side && (!kind || i.kind === kind));
      let res = all.filter((i) => (!kind || i.kind === kind) && (!cst.year || (+cst.year >= i.from && +cst.year <= i.to)) && (!cst.side || !i.side || i.side === cst.side) && (!cst.today || i.stock === 'today'));
      if (cst.sort === 'cheap') res = res.slice().sort((a, c) => a.price - c.price);
      if (cst.sort === 'dear') res = res.slice().sort((a, c) => c.price - a.price);
      $('catNote').textContent = 'Показано: ' + res.length;
      $('catResults').innerHTML = res.map(cardHTML).join('');
      $('catEmpty').hidden = res.length > 0;
      $('catList').hidden = false;
      return;
    }
    $('crumbs').innerHTML = '';
    $('catH').textContent = 'Каталог';
    $('catSub').textContent = 'Выберите марку машины или найдите запчасть строкой поиска';
    $('catTiles').innerHTML = brands().map((b) => '<a class="tile" href="' + toUrl('b-' + slug(b.name)) + '"><span><b>' + brandIcon(b.name) + esc(b.name) + '</b><small><span class="nw">' + plural(b.cars.size, 'модель', 'модели', 'моделей') + '<i class="dot"> ·</i></span> <span class="nw">' + plural(b.n, 'запчасть', 'запчасти', 'запчастей') + '</span></small></span>' + ARROW + '</a>').join('');
  }

  // ---------- экраны ----------
  // Подбор по автомобилю на главной: марка → модель → год
  const opt = (value, text, cur) => '<option value="' + esc(value) + '"' + (String(value) === String(cur) ? ' selected' : '') + '>' + esc(text) + '</option>';
  function fillByCar(brand, car, year) {
    const models = brand ? carsOf(brand).map((c) => c.car).filter((c) => DB.cars[c] && DB.cars[c].market === st.market).sort() : [];
    $('hBrand').innerHTML = opt('', 'Марка', brand) + brands().map((b) => b.name).sort().map((b) => opt(b, b, brand)).join('');
    $('hModel').innerHTML = opt('', 'Модель', car) + models.map((c) => opt(c, modelOf(c), car)).join('');
    $('hModel').disabled = !brand;
    let yh = opt('', 'Любой год', year);
    if (car) for (let y = DB.cars[car].years[1]; y >= DB.cars[car].years[0]; y--) yh += opt(y, y, year);
    $('hYear').innerHTML = yh;
    $('hYear').disabled = !car;
    $('hErr').hidden = true;
  }
  // Виды запчастей, которые есть в каталоге: сначала основные, затем остальные в порядке KIND_LIST
  function homeKinds() {
    const has = KIND_LIST.filter((k) => DB.items.some((i) => i.kind === k[0] && i.market === st.market));
    const pos = (k) => { const n = MAIN_KINDS.indexOf(k[0]); return n < 0 ? MAIN_KINDS.length : n; };
    return has.sort((a, b) => pos(a) - pos(b));
  }
  function openByCar(open) {
    $('byCar').hidden = !open;
    $('byCarBtn').setAttribute('aria-expanded', open);
  }
  function showByCar() {
    fillByCar(my ? brandOf(my.car) : '', my ? my.car : '', my ? my.year : '');
    $('hKind').innerHTML = opt('', 'Любая запчасть', '') + homeKinds().map((k) => opt(k[0], k[1], '')).join('');
    openByCar(!!my);
  }
  function showHome() {
    showByCar();
    $('homeQ').value = st.q;
    if ($('cats')) $('cats').innerHTML = KIND_LIST.map((k) => '<button class="chip" type="button" data-kind="' + esc(k[0]) + '">' + esc(k[1]) + '</button>').join('');
    const pop = (DB.popular || []).filter((c) => DB.cars[c] && DB.cars[c].market === st.market);
    const list = pop.length ? pop : Object.keys(DB.cars).filter((c) => DB.cars[c].market === st.market);
    if ($('models')) $('models').innerHTML = list.map((c) => '<a class="chip" href="' + toUrl('m-' + slug(c)) + '"><small>' + esc(brandOf(c)) + '</small>' + esc(modelOf(c)) + '</a>').join('');
    $('kinds').innerHTML = homeKinds().filter((k) => MAIN_KINDS.indexOf(k[0]) >= 0).map((k) => '<button class="kind" type="button" data-kind="' + esc(k[0]) + '">' + icon(k[0]) + '<span>' + esc(k[1]) + '</span></button>').join('');
    $('brands').innerHTML = brands().map((b) => '<a class="bchip" href="' + toUrl('b-' + slug(b.name)) + '">' + brandIcon(b.name) + esc(b.name) + '</a>').join('') + '<a class="bchip all" href="' + toUrl('catalog') + '">Все марки</a>';
  }
  function showSearch() {
    $('searchQ').value = st.q;
    carOptions($('fCar'), true);
    yearOptions($('fYear'), st.car, st.year);
    $('fKind').innerHTML = '<option value="">Любая запчасть</option>' + KIND_LIST.filter((k) => DB.items.some((i) => i.kind === k[0])).map((k) => '<option value="' + esc(k[0]) + '"' + (st.kind === k[0] ? ' selected' : '') + '>' + esc(k[1]) + '</option>').join('');
    $('fSide').value = st.side || '';
    $('fSide').hidden = !DB.items.some((i) => i.side && (!st.kind || i.kind === st.kind));
    $('fToday').checked = !!st.today;
    $('fSort').value = st.sort;
    const r = find();
    let note = r.numMiss ? 'Такого номера нет в каталоге' : r.missWords ? 'Не нашли в каталоге: «' + r.missWords.join(' ') + '»' : r.noCombo ? 'Такого сочетания в каталоге нет' : r.exact ? 'Точное совпадение по номеру' : 'Найдено: ' + r.res.length;
    if (r.unknown.length) note += ' · не учли: ' + r.unknown.join(', ');
    const got = r.info && !r.numMiss ? r.info.understood.filter((u) => !/раскладке|номер/.test(u)).map((u) => u.replace(/ \(.*\)$/, '')) : [];
    if (got.length) note += ' · поняли: ' + got.join(', ');
    if (!r.res.length && r.unknown.some((t) => /\d/.test(t) && /[a-zа-я]/i.test(t))) note = 'Такого номера нет в каталоге';
    $('rnote').textContent = note;
    $('results').innerHTML = r.res.map(cardHTML).join('');
    $('empty').hidden = r.res.length > 0;
    save();
    if (PATHS && location.pathname === '/poisk') { const u = '/poisk' + (st.q.trim() ? '?q=' + encodeURIComponent(st.q.trim()) : ''); if (u !== location.pathname + location.search) history.replaceState(null, '', u); }
  }
  // Блок подбора на карточке: два списка и ответ «подходит / не подходит»
  function fitHTML(i) {
    const car = my ? my.car : '';
    const year = my ? my.year : '';
    const cars = Object.keys(DB.cars).filter((c) => DB.cars[c].market === st.market).sort();
    const ys = car ? DB.cars[car].years : null;
    let yh = '<option value="">Год</option>';
    if (ys) for (let y = ys[1]; y >= ys[0]; y--) yh += '<option' + (String(y) === String(year) ? ' selected' : '') + '>' + y + '</option>';
    const picks = '<div class="carpick"><select class="field" id="pCar" aria-label="Машина"><option value="">Модель</option>' +
      cars.map((c) => '<option' + (c === car ? ' selected' : '') + '>' + esc(c) + '</option>').join('') +
      '</select><select class="field" id="pYear" aria-label="Год"' + (car ? '' : ' disabled') + '>' + yh + '</select></div>';
    const wrong = car && (i.car !== car || (year && !(+year >= i.from && +year <= i.to)));
    if (wrong) return '<div class="fitwarn">По каталогу не подходит к вашей машине: ' + withBrand(carText(car, year)) + '. <button type="button" data-ask>Оставить заявку</button>' + picks + '</div>';
    if (car && year) return '<div class="fitwarn good">По каталогу подходит к вашей машине: ' + withBrand(carText(car, year)) + picks + '</div>';
    return '<div class="fitbox"><b>Подойдёт ли к вашей машине?</b><span>' + (car ? 'Выберите год выпуска' : 'Выберите один раз, сайт запомнит') + '</span>' + picks + '</div>';
  }
  // «Вы смотрели»: до 4 последних открытых запчастей, свежие первыми. Снятые из каталога пропускаем
  function showRecent(i) {
    const saved = store.get('zz-recent', []);
    const others = (Array.isArray(saved) ? saved : []).filter((id) => id !== i.id && byId(id));
    const list = [i.id].concat(others).slice(0, 4);
    store.set('zz-recent', list);
    $('pRecent').innerHTML = list.slice(1).map((id) => cardHTML(byId(id))).join('');
    $('pRecentBox').hidden = list.length < 2;
  }
  // Системное окно «Поделиться», а где его нет, копирование ссылки
  let tipTimer = 0;
  async function shareProduct() {
    const i = byId($('pActs').dataset.id);
    const url = new URL(toUrl('p-' + i.id), location.href).href;
    if (navigator.share) {
      try { await navigator.share({ title: title(i), url: url }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; } // окно закрыли: молчим
    }
    try { await navigator.clipboard.writeText(url); }
    catch (e) { window.prompt('Скопируйте ссылку', url); return; }
    $('shareTip').textContent = 'Ссылка скопирована';
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => { $('shareTip').textContent = ''; }, 2000);
  }
  function showProduct(id) {
    const i = byId(id);
    if (!i) { go('search', true); return; }
    $('pPic').innerHTML = icon(i.kind);
    $('pTitle').innerHTML = withBrand(title(i));
    $('pSub').textContent = fit(i) + ' · код ' + i.code;
    if (!i.pair_price && qty === 'pair') qty = 'one';
    $('pQty').innerHTML = i.pair_price ? '<button type="button" data-q="one" aria-pressed="' + (qty === 'one') + '"><small>Одна</small><b>' + i.price + ' BYN</b></button><button type="button" data-q="pair" aria-pressed="' + (qty === 'pair') + '"><small>Пара, левая и правая</small><b>' + i.pair_price + ' BYN</b></button>' : '';
    $('pQty').hidden = !i.pair_price;
    $('pPrice').textContent = (qty === 'pair' ? i.pair_price : i.price) + ' BYN';
    $('pEta').textContent = DB.stock_labels[i.stock];
    $('pEta').className = 'eta' + (i.stock === 'today' ? ' today' : '');
    $('pFits').innerHTML = withBrand(i.car + ' ' + i.from + '–' + i.to + ', американская версия');
    $('pKit').textContent = i.kit;
    $('pFit').innerHTML = fitHTML(i);
    const inCart = cart.some((c) => c.id === i.id);
    $('pActs').innerHTML = inCart
      ? '<div class="two"><a class="btn line" href="' + toUrl(backTo) + '">Ещё запчасть</a><a class="btn" href="' + toUrl('zayavka') + '">Перейти к заявке · ' + cart.length + '</a></div>'
      : '<button class="btn lg wide" type="button" id="addBtn">Добавить в заявку</button><button class="btn line wide" type="button" id="vinBtn">Отправить VIN на проверку</button>';
    const more = DB.items.filter((x) => x.car === i.car && x.id !== i.id);
    $('pMoreH').innerHTML = 'Ещё для ' + withBrand(i.car) + ' <a class="small" href="' + toUrl('m-' + slug(i.car)) + '" style="font-weight:600;margin-left:8px">Все запчасти модели</a>';
    $('pMore').innerHTML = more.map(cardHTML).join('');
    $('pMoreBox').hidden = !more.length;
    showRecent(i);
    $('shareTip').textContent = '';
    $('pActs').dataset.id = i.id;
  }
  // Контакт из прошлой отправленной заявки: только телефон или ник и способ связи
  const CHANNELS = ['telegram', 'call', 'viber'];
  function fillContact() {
    const saved = store.get('zz-contact', null);
    const ok = !!(saved && typeof saved.contact === 'string' && saved.contact);
    $('rForget').hidden = !ok;
    if (!ok || $('rContact').value) return; // набранное сейчас не перезаписываем
    $('rContact').value = saved.contact;
    if (CHANNELS.indexOf(saved.channel) >= 0) $('reqForm').elements.channel.value = saved.channel;
  }
  function showForm() {
    fillContact();
    const rows = cart.map((c, k) => {
      const i = byId(c.id);
      if (!i) return '';
      const p = c.qty === 'pair' ? i.pair_price : i.price;
      return '<div class="row"><div><b>' + withBrand(title(i)) + '</b><small>' + (c.qty === 'pair' ? 'Пара' : '1 шт') + ' · ' + p + ' BYN · код ' + esc(i.code) + '</small></div><button class="x" type="button" data-rm="' + k + '" aria-label="Убрать строку"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>';
    }).join('');
    $('rRows').innerHTML = rows;
    const sum = cart.reduce((a, c) => { const i = byId(c.id); return a + (i ? (c.qty === 'pair' ? i.pair_price : i.price) : 0); }, 0);
    $('rSum').hidden = !cart.length;
    $('rSum').textContent = 'Выбранные запчасти: ' + sum + ' BYN. Остальное посчитает менеджер.';
    // Поле «Машина»: сначала та, с которой нажали кнопку заявки, потом запомненная. Введённое вручную не трогаем
    const field = $('rCar');
    const first = cart.length ? byId(cart[0].id) : null;
    const auto = askCar || (my ? carText(my.car, my.year) : st.car ? carText(st.car, st.year) : first ? first.car + ' ' + first.from + '–' + first.to : '');
    if (askCar || !field.value || field.value === field.dataset.auto) { field.value = auto; field.dataset.auto = auto; }
    askCar = '';
  }
  function showSent() {
    $('sNum').textContent = lastSent ? lastSent.number : '';
    $('sSum').textContent = lastSent ? lastSent.text : '';
  }

  const VIEWS = ['home', 'search', 'catalog', 'product', 'zayavka', 'sent', 'b2b', 'privacy', 'consent', 'about'];
  let cur = '';
  let curHash = '';
  const scrolls = {};
  function route() {
    let h = curKey();
    if (PATHS && location.hash.length > 1 && !location.pathname.replace(/\/(index\.html)?$/, '')) { const old = location.hash.slice(1); h = /^(p|b|m)-/.test(old) || VIEWS.indexOf(old) >= 0 ? old : 'home'; history.replaceState(null, '', keyToPath(h)); }
    if (PATHS && h === 'search') { const q = new URLSearchParams(location.search).get('q'); if (q != null && q !== st.q) Object.assign(st, { q: q, kind: '', car: '', year: '', side: '', today: false }); }
    let v = h.startsWith('p-') ? 'product' : /^(b|m)-/.test(h) ? 'catalog' : (VIEWS.indexOf(h) >= 0 ? h : 'home');
    if (curHash) scrolls[curHash] = window.scrollY;
    if (cur === 'search' || cur === 'home' || cur === 'catalog') backTo = curHash;
    VIEWS.forEach((x) => { $('v-' + x).hidden = x !== v; });
    if (v === 'home') showHome();
    if (v === 'search') showSearch();
    if (v === 'catalog') showCatalog(h);
    if (v === 'product') { qty = 'one'; showProduct(h.slice(2)); }
    if (v === 'zayavka') showForm();
    if (v === 'sent') showSent();
    window.scrollTo(0, cur === 'product' && v !== 'product' && scrolls[h] ? scrolls[h] : 0);
    cur = v; curHash = h;
    setMeta(v, h);
    cartCount();
    renderMy();
  }
  function goSearch() { if (cur === 'search') { showSearch(); window.scrollTo(0, 0); } else go('search'); }

  // ---------- события ----------
  function bind() {
    document.addEventListener('click', (e) => {
      const m = e.target.closest('[data-m]');
      if (m) { st.market = m.dataset.m; if (st.car && DB.cars[st.car].market !== st.market) { st.car = ''; st.year = ''; } renderMarket(); if (cur === 'search') showSearch(); if (cur === 'home') showHome(); save(); return; }
      const k = e.target.closest('[data-kind]');
      if (k) { Object.assign(st, { kind: k.dataset.kind, q: '', car: my ? my.car : '', year: my ? my.year : '', side: '', today: false }); goSearch(); return; }
      const c = e.target.closest('[data-car]');
      if (c) { st.car = c.dataset.car; st.year = ''; st.q = ''; st.kind = ''; goSearch(); return; }
      const q = e.target.closest('[data-q]');
      if (q) { qty = q.dataset.q; showProduct($('pActs').dataset.id); return; }
      if (e.target.closest('[data-ask]')) {
        const i = byId($('pActs').dataset.id);
        askCar = carText(my.car, my.year);
        go('zayavka');
        setTimeout(() => { if (!$('rList').value) $('rList').value = i.name; }, 0);
        return;
      }
      if (e.target.closest('#shareBtn')) { shareProduct(); return; }
      const rm = e.target.closest('[data-rm]');
      if (rm) { cart.splice(+rm.dataset.rm, 1); save(); showForm(); cartCount(); return; }
      if (e.target.closest('#addBtn') || e.target.closest('#vinBtn')) {
        const id = +$('pActs').dataset.id;
        if (!cart.some((x) => x.id === id)) cart.push({ id: id, qty: qty });
        save(); cartCount();
        if (e.target.closest('#vinBtn')) { go('zayavka'); setTimeout(() => $('rVin').focus(), 50); }
        else showProduct(id);
      }
    });
    $('homeForm').addEventListener('submit', (e) => { e.preventDefault(); if (!$('homeQ').value.trim()) { go('catalog', true); return; } Object.assign(st, { q: $('homeQ').value, kind: '', car: '', year: '', side: '', today: false }); goSearch(); });
    $('byCarBtn').addEventListener('click', () => { openByCar($('byCar').hidden); });
    $('hBrand').addEventListener('change', () => { fillByCar($('hBrand').value, '', ''); });
    $('hKind').addEventListener('change', () => { $('hErr').hidden = true; });
    $('hModel').addEventListener('change', () => { fillByCar($('hBrand').value, $('hModel').value, ''); });
    $('byCar').addEventListener('submit', (e) => {
      e.preventDefault();
      const car = $('hModel').value;
      const kind = $('hKind').value;
      if (!car && !kind) { $('hErr').hidden = false; $($('hBrand').value ? 'hModel' : 'hBrand').focus(); return; }
      const year = car ? $('hYear').value : '';
      if (car) setMy(car, year);
      Object.assign(st, { q: '', kind: kind, side: '', today: false, car: car, year: year });
      goSearch();
    });
    $('searchForm').addEventListener('submit', (e) => { e.preventDefault(); if (!$('searchQ').value.trim() && !st.car && !st.kind) { go('catalog', true); return; } st.q = $('searchQ').value; showSearch(); $('searchQ').blur(); });
    let t;
    $('searchQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { st.q = $('searchQ').value; showSearch(); }, 250); });
    // «Любая машина» снимает только фильтр: запомненную машину стирает кнопка «Сбросить»
    $('fCar').addEventListener('change', () => { st.car = $('fCar').value; st.year = my && my.car === st.car ? my.year : ''; if (st.car) setMy(st.car, st.year); showSearch(); });
    $('fYear').addEventListener('change', () => { st.year = $('fYear').value; if (st.car) setMy(st.car, st.year); showSearch(); });
    $('pFit').addEventListener('change', (e) => {
      const id = e.target.id;
      if (id === 'pCar') setMy($('pCar').value, '');
      else if (id === 'pYear') setMy(my.car, $('pYear').value);
      else return;
      showProduct($('pActs').dataset.id);
      $(id).focus({ preventScroll: true });
    });
    $('mycarEdit').addEventListener('click', () => { Object.assign(st, { q: '', kind: '', side: '', today: false, car: my.car, year: my.year }); goSearch(); });
    $('mycarReset').addEventListener('click', () => {
      setMy('');
      st.car = ''; st.year = ''; save();
      if ($('rCar').value === $('rCar').dataset.auto) $('rCar').value = '';
      if (cur === 'home') showByCar();
      if (cur === 'search') showSearch();
      if (cur === 'product') showProduct($('pActs').dataset.id);
      if (cur === 'zayavka') showForm();
    });
    $('fKind').addEventListener('change', () => { st.kind = $('fKind').value; showSearch(); });
    $('fSide').addEventListener('change', () => { st.side = $('fSide').value; showSearch(); });
    $('fToday').addEventListener('change', () => { st.today = $('fToday').checked; showSearch(); });
    $('fSort').addEventListener('change', () => { st.sort = $('fSort').value; showSearch(); });
    $('resetF').addEventListener('click', () => { Object.assign(st, { q: '', car: '', year: '', kind: '', side: '', today: false }); showSearch(); });
    $('cAsk').addEventListener('click', () => { askCar = carText(cst.car, cst.year || (my && my.car === cst.car ? my.year : '')); });
    $('askQ').addEventListener('click', () => { const q = st.q; askCar = st.car ? carText(st.car, st.year) : my ? carText(my.car, my.year) : ''; go('zayavka'); setTimeout(() => { if (q && !$('rList').value) $('rList').value = q; }, 0); });
    $('backBtn').addEventListener('click', () => { go(backTo); });
    $('rPhotos').addEventListener('change', () => {
      const f = Array.from($('rPhotos').files || []);
      $('rPhotoLabel').textContent = f.length ? 'Фото выбрано: ' + f.length + ' (нажмите, чтобы заменить)' : 'Прикрепить фото повреждений';
      $('rThumbs').innerHTML = '';
      f.slice(0, 8).forEach((file) => { const img = document.createElement('img'); img.alt = ''; img.src = URL.createObjectURL(file); $('rThumbs').appendChild(img); });
    });
    $('rForget').addEventListener('click', () => {
      try { localStorage.removeItem('zz-contact'); } catch (e) {}
      $('rContact').value = ''; $('reqForm').elements.channel.value = 'telegram';
      $('rForget').hidden = true; $('rContact').focus();
    });
    $('rContact').addEventListener('input', () => { $('rErr').hidden = true; $('rContact').style.borderColor = ''; });
    $('rAgree').addEventListener('change', () => { $('rAgreeErr').hidden = true; $('rAgreeBox').classList.remove('bad'); });
    $('reqForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const contact = $('rContact').value.trim();
      if (!contact) { $('rErr').hidden = false; $('rContact').style.borderColor = 'var(--err)'; $('rContact').focus(); return; }
      if (!$('rAgree').checked) { $('rAgreeErr').hidden = false; $('rAgreeBox').classList.add('bad'); $('rAgree').focus(); return; }
      if (!cart.length && !$('rList').value.trim() && !($('rPhotos').files || []).length) { $('rList').focus(); $('rList').placeholder = 'Добавьте хотя бы одну запчасть, список или фото'; return; }
      const fd = new FormData($('reqForm'));
      fd.append('items', JSON.stringify(cart.map((c) => { const i = byId(c.id); return { code: i.code, name: title(i), qty: c.qty, price: c.qty === 'pair' ? i.pair_price : i.price }; })));
      $('rSend').disabled = true; $('rSend').textContent = 'Отправляем…';
      try {
        const r = await window.zazorSend(fd);
        if (!r || !r.ok) throw new Error('fail');
        const lines = cart.length + ($('rList').value.trim() ? $('rList').value.trim().split(/\n+/).length : 0);
        lastSent = { number: r.number, text: 'Машина: ' + ($('rCar').value || 'не указана') + '. Строк в заявке: ' + lines + '. Фото: ' + ($('rPhotos').files || []).length + '.' };
        store.set('zz-contact', { contact: contact, channel: fd.get('channel') });
        cart = []; save(); $('reqForm').reset(); $('rThumbs').innerHTML = ''; $('rPhotoLabel').textContent = 'Прикрепить фото повреждений';
        go('sent');
      } catch (err) {
        $('rErr').hidden = false; $('rErr').textContent = window.zazorLastError || 'Не получилось отправить. Попробуйте ещё раз.';
      } finally { $('rSend').disabled = false; $('rSend').textContent = 'Отправить заявку'; }
    });
    $('catForm').addEventListener('submit', (e) => { e.preventDefault(); if (!$('catQ').value.trim()) { $('catQ').focus(); return; } Object.assign(st, { q: $('catQ').value, kind: '', car: '', year: '', side: '', today: false }); goSearch(); });
    $('cYear').addEventListener('change', () => { cst.year = $('cYear').value; showCatalog(curHash); });
    $('cSide').addEventListener('change', () => { cst.side = $('cSide').value; showCatalog(curHash); });
    $('cToday').addEventListener('change', () => { cst.today = $('cToday').checked; showCatalog(curHash); });
    $('cSort').addEventListener('change', () => { cst.sort = $('cSort').value; showCatalog(curHash); });
    $('cReset').addEventListener('click', () => { Object.assign(cst, { year: '', side: '', today: false }); showCatalog(curHash); });
    window.addEventListener('hashchange', () => { if (!PATHS) route(); else if (location.hash.length > 1) route(); });
    if (PATHS) {
      window.addEventListener('popstate', route);
      document.addEventListener('click', (e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const a = e.target.closest('a[href]'); if (!a || a.target || a.hasAttribute('download')) return;
        const u = new URL(a.href, location.href); if (u.origin !== location.origin) return;
        const k = pathToKey(u.pathname); if (!k) return;
        e.preventDefault(); go(k);
      });
    }
  }

  fetch('data/catalog.json?v=202612241910').then((r) => r.json()).then((d) => {
    DB = d;
    if (my && !DB.cars[my.car]) my = null;
    renderMarket();
    fixLinks();
    bind();
    route();
  }).catch(() => {
    document.querySelector('main').innerHTML = '<div class="wrap" style="padding:40px 0"><h2>Не удалось загрузить каталог</h2><p class="mut">Откройте сайт через веб-сервер или хостинг: файл data/catalog.json не читается напрямую с диска.</p></div>';
  });
}
