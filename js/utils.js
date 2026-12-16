(function () {
  window.SRM = window.SRM || {};

  function el(id) {
    return document.getElementById(id);
  }

  function showError(msg) {
    var box = el('errorBox');
    if (!box) return;
    if (!msg) {
      box.style.display = 'none';
      box.textContent = '';
      return;
    }
    box.textContent = 'Fejl: ' + msg;
    box.style.display = 'block';
  }

  function maxInList(arr, getter) {
    var m = 0;
    for (var i = 0; i < arr.length; i++) {
      var v = getter ? getter(arr[i]) : arr[i];
      if (v > m) m = v;
    }
    return m;
  }

  function formatTime(sec) {
    var total = Math.max(0, Math.floor(sec || 0));
    var m = String(Math.floor(total / 60));
    var s = String(total % 60);
    if (m.length < 2) m = '0' + m;
    if (s.length < 2) s = '0' + s;
    return m + ':' + s;
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function escapeHtml(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  window.onerror = function (message, source, lineno) {
    var file = source ? String(source).split('/').pop().split('?')[0] : 'ukendt fil';
    showError('JavaScript-fejl i ' + file + ' linje ' + lineno + ': ' + message);
  };

  window.SRM.utils = {
    el: el,
    showError: showError,
    maxInList: maxInList,
    formatTime: formatTime,
    sleep: sleep,
    escapeHtml: escapeHtml
  };
})();
