/*
  Отправка заявки на сервер (send.php).
  Фото перед отправкой уменьшаются в браузере (до 1600 px по длинной стороне, JPEG),
  чтобы заявка с фото с телефона уместилась в лимиты хостинга.
  Никаких токенов и адресов здесь нет: всё это знает только send.php на сервере.
*/
(function () {
  var STARTED = Date.now();
  var MAX_PHOTOS = 8;
  var MAX_SIDE = 1600;
  var QUALITY = 0.82;
  var MAX_TOTAL = 24 * 1024 * 1024; // запас до лимита хостинга 30 Мб на запрос

  function shrink(file) {
    return new Promise(function (resolve) {
      if (!/^image\//.test(file.type)) return resolve(file);
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        var k = Math.min(1, MAX_SIDE / Math.max(w, h));
        if (k === 1 && file.size < 1.5 * 1024 * 1024 && /jpeg|png|webp/.test(file.type)) { URL.revokeObjectURL(url); return resolve(file); }
        var c = document.createElement('canvas');
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) {
          if (!b) return resolve(file);
          resolve(new File([b], (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }));
        }, 'image/jpeg', QUALITY);
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }

  window.zazorSend = async function (formData) {
    window.zazorLastError = '';
    var files = formData.getAll('photos').filter(function (f) { return f && f.size > 0; });
    formData.delete('photos');
    var total = 0;
    for (var i = 0; i < files.length && i < MAX_PHOTOS; i++) {
      var f = await shrink(files[i]);
      if (total + f.size > MAX_TOTAL) break;
      total += f.size;
      formData.append('photos[]', f, f.name);
    }
    formData.set('form_started', String(STARTED));
    try {
      var r = await fetch('send.php', { method: 'POST', body: formData, credentials: 'same-origin' });
      var j = null;
      try { j = await r.json(); } catch (e) { j = null; }
      if (!j) { window.zazorLastError = 'Сервер не ответил. Попробуйте ещё раз или позвоните нам.'; return { ok: false }; }
      if (!j.ok) window.zazorLastError = j.error || '';
      return j;
    } catch (e) {
      window.zazorLastError = 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.';
      return { ok: false };
    }
  };
})();
