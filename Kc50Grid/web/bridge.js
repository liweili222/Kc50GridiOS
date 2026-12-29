(function () {
  if (!window.webkit || !window.webkit.messageHandlers || !window.webkit.messageHandlers.kcFetch) return;
  var pending = {};
  var seq = 1;

  var OrigTextDecoder = window.TextDecoder;
  if (OrigTextDecoder) {
    var LegacyTextDecoder = function (label, options) {
      var l = String(label || 'utf-8').toLowerCase();
      if (l === 'gbk' || l === 'gb2312' || l === 'gb18030' || l === 'gb-2312') {
        this._inner = new OrigTextDecoder('utf-8', options);
        this.encoding = 'utf-8';
      } else {
        return new OrigTextDecoder(label, options);
      }
    };
    LegacyTextDecoder.prototype.decode = function (input, options) {
      return this._inner.decode(input, options);
    };
    window.TextDecoder = LegacyTextDecoder;
  }

  window.__kcFetchResolve = function (id, ok, status, b64) {
    var p = pending[id];
    if (!p) return;
    delete pending[id];
    var bin = '';
    try { bin = window.atob(b64 || ''); } catch (e) { bin = ''; }
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var buf = bytes.buffer;
    p.resolve({
      ok: !!ok,
      status: status,
      json: function () {
        return Promise.resolve().then(function () {
          return JSON.parse(new TextDecoder('utf-8').decode(bytes));
        });
      },
      arrayBuffer: function () { return Promise.resolve(buf.slice(0)); },
      text: function () { return Promise.resolve(new TextDecoder('utf-8').decode(bytes)); }
    });
  };

  var origFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : ((input && input.url) || String(input || ''));
    if (/^https?:\/\//i.test(url)) {
      return new Promise(function (resolve, reject) {
        var id = seq++;
        var timer = setTimeout(function () {
          if (pending[id]) {
            delete pending[id];
            reject(new Error('timeout'));
          }
        }, 10000);
        pending[id] = {
          resolve: function (r) {
            clearTimeout(timer);
            resolve(r);
          }
        };
        try {
          window.webkit.messageHandlers.kcFetch.postMessage({ id: id, url: url });
        } catch (e) {
          clearTimeout(timer);
          delete pending[id];
          reject(e);
        }
      });
    }
    if (origFetch) return origFetch(input, init);
    return Promise.reject(new Error('fetch unavailable'));
  };

  window.AndroidBridge = {
    notifyAlert: function (title, message) {
      try {
        window.webkit.messageHandlers.kcBridge.postMessage({
          action: 'notify',
          title: String(title || ''),
          message: String(message || '')
        });
      } catch (e) {}
    },
    copyText: function (text) {
      try {
        window.webkit.messageHandlers.kcBridge.postMessage({ action: 'copy', text: String(text || '') });
      } catch (e) {}
    },
    setKeepScreenOn: function (on) {
      try {
        window.webkit.messageHandlers.kcBridge.postMessage({ action: 'keepScreen', on: !!on });
      } catch (e) {}
    }
  };
})();
