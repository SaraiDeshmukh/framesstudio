// Loading helpers for the try-on, written for phones on slow or patchy
// networks: everything has a time limit, is tried again, and the big
// face-tracking files are downloaded once and reported on as they arrive.
// No DOM, so the timing logic is unit-tested (tests/loader.test.mjs).

function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

// Rejects with code 'timeout' if `promise` hasn't settled after `ms`.
export function withTimeout(promise, ms, what) {
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () { reject(Object.assign(new Error((what || 'Loading') + ' took too long'), { code: 'timeout' })); }, ms);
    promise.then(function (v) { clearTimeout(timer); resolve(v); }, function (e) { clearTimeout(timer); reject(e); });
  });
}

// Runs fn() until it succeeds, at most `tries` times, waiting a little longer
// each time. An error marked `permanent` is not tried again.
export function retry(fn, tries, firstDelayMs) {
  var delay = firstDelayMs == null ? 500 : firstDelayMs;
  return Promise.resolve().then(fn).catch(function (e) {
    if (tries <= 1 || (e && e.permanent)) throw e;
    return wait(delay).then(function () { return retry(fn, tries - 1, delay * 2); });
  });
}

// Downloads a file as bytes. Gives up only when nothing has arrived for
// `stallMs` (a slow download that is still moving is left alone), and calls
// onBytes(receivedSoFar) as it goes.
export function download(url, opts) {
  opts = opts || {};
  var stallMs = opts.stallMs || 15000, fetchFn = opts.fetch || fetch;
  return new Promise(function (resolve, reject) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null, timer = 0, done = false;
    function finish(fn, v) { if (done) return; done = true; clearTimeout(timer); fn(v); }
    function alive() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        finish(reject, Object.assign(new Error('Download stalled: ' + url), { code: 'timeout' }));
        if (ctl) ctl.abort();
      }, stallMs);
    }
    alive();
    fetchFn(url, { credentials: 'omit', signal: ctl ? ctl.signal : undefined }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url);
      if (!r.body || !r.body.getReader) return r.arrayBuffer().then(function (b) { return new Uint8Array(b); });
      var reader = r.body.getReader(), parts = [], total = 0;
      return (function next() {
        return reader.read().then(function (c) {
          if (c.done) {
            var out = new Uint8Array(total), at = 0;
            parts.forEach(function (p) { out.set(p, at); at += p.length; });
            return out;
          }
          alive();
          parts.push(c.value); total += c.value.length;
          if (opts.onBytes) opts.onBytes(total);
          return next();
        });
      })();
    }).then(function (b) { if (opts.onBytes) opts.onBytes(b.length); finish(resolve, b); }, function (e) { finish(reject, e); });
  });
}

// The face model's server only lets browsers keep it for an hour. It never
// changes (its address carries its version), so it is kept in the browser's
// own cache instead. A cache that is blocked or full is simply skipped.
var STORE = 'fts-model-v1';
export function downloadKept(url, opts) {
  function open() { try { return typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(STORE).catch(function () { return null; }); } catch (e) { return Promise.resolve(null); } }
  return withTimeout(open(), 3000).catch(function () { return null; }).then(function (store) {
    var hit = store ? withTimeout(store.match(url).then(function (r) { return r ? r.arrayBuffer() : null; }), 5000).catch(function () { return null; }) : Promise.resolve(null);
    return hit.then(function (buf) {
      if (buf && buf.byteLength) { if (opts && opts.onBytes) opts.onBytes(buf.byteLength); return new Uint8Array(buf); }
      return download(url, opts).then(function (bytes) {
        if (store) store.put(url, new Response(bytes.slice().buffer, { headers: { 'Content-Type': 'application/octet-stream' } })).catch(function () {});
        return bytes;
      });
    });
  });
}
