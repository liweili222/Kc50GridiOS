(function (root) {
  'use strict';

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function roundTo(value, digits) {
    var p = Math.pow(10, digits);
    return Math.round(value * p) / p;
  }

  function sma(values, period) {
    var out = new Array(values.length);
    var sum = 0;
    for (var i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      out[i] = i >= period - 1 ? sum / period : null;
    }
    return out;
  }

  function bollinger(values, period, mult) {
    var mid = sma(values, period);
    var upper = new Array(values.length);
    var lower = new Array(values.length);
    for (var i = 0; i < values.length; i++) {
      if (mid[i] === null || mid[i] === undefined) {
        upper[i] = null;
        lower[i] = null;
        continue;
      }
      var sum = 0;
      for (var j = i - period + 1; j <= i; j++) {
        var diff = values[j] - mid[i];
        sum += diff * diff;
      }
      var std = Math.sqrt(sum / period);
      upper[i] = mid[i] + mult * std;
      lower[i] = mid[i] - mult * std;
    }
    return { mid: mid, upper: upper, lower: lower };
  }

  function rsi(values, period) {
    var out = new Array(values.length);
    for (var i = 0; i < values.length; i++) out[i] = null;
    if (values.length <= period) return out;
    var gain = 0;
    var loss = 0;
    for (var i = 1; i <= period; i++) {
      var d = values[i] - values[i - 1];
      if (d >= 0) gain += d;
      else loss -= d;
    }
    var avgGain = gain / period;
    var avgLoss = loss / period;
    out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    for (var k = period + 1; k < values.length; k++) {
      var delta = values[k] - values[k - 1];
      avgGain = (avgGain * (period - 1) + Math.max(delta, 0)) / period;
      avgLoss = (avgLoss * (period - 1) + Math.max(-delta, 0)) / period;
      out[k] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
  }

  function atr(bars, period) {
    var out = new Array(bars.length);
    for (var i = 0; i < bars.length; i++) out[i] = null;
    if (bars.length <= period) return out;
    var trs = [];
    for (var j = 1; j < bars.length; j++) {
      var high = bars[j].high;
      var low = bars[j].low;
      var prevClose = bars[j - 1].close;
      trs.push(Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose)));
    }
    var sum = 0;
    for (var k = 0; k < period; k++) sum += trs[k];
    var current = sum / period;
    out[period] = current;
    for (var m = period; m < trs.length; m++) {
      current = (current * (period - 1) + trs[m]) / period;
      out[m + 1] = current;
    }
    return out;
  }

  function tdSequential(closes, compare, target) {
    compare = compare || 4;
    target = target || 9;
    var up = new Array(closes.length);
    var down = new Array(closes.length);
    var u = 0;
    var d = 0;
    for (var i = 0; i < closes.length; i++) {
      if (i < compare) {
        up[i] = 0;
        down[i] = 0;
        continue;
      }
      if (closes[i] > closes[i - compare]) {
        u = u >= target ? 1 : u + 1;
        d = 0;
      } else if (closes[i] < closes[i - compare]) {
        d = d >= target ? 1 : d + 1;
        u = 0;
      } else {
        u = 0;
        d = 0;
      }
      up[i] = u;
      down[i] = d;
    }
    return { up: up, down: down, compare: compare, target: target };
  }

  function latest(values) {
    if (!values || !values.length) return null;
    for (var i = values.length - 1; i >= 0; i--) {
      if (values[i] !== null && values[i] !== undefined && !isNaN(values[i])) return values[i];
    }
    return null;
  }

  function fee(amount, rate, minFee) {
    return Math.max(amount * rate, minFee || 0);
  }

  function formatPrice(value) {
    if (value === null || value === undefined || isNaN(value)) return '--';
    return Number(value).toFixed(3);
  }

  function formatPct(value, digits) {
    if (value === null || value === undefined || isNaN(value)) return '--';
    return (value >= 0 ? '+' : '') + Number(value).toFixed(digits === undefined ? 2 : digits) + '%';
  }

  function formatMoney(value) {
    if (value === null || value === undefined || isNaN(value)) return '--';
    var negative = value < 0;
    var v = Math.abs(value);
    var fixed = v >= 10000 ? v.toFixed(0) : v.toFixed(2);
    var parts = fixed.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (negative ? '-' : '') + parts.join('.');
  }

  function todayStr() {
    var d = new Date();
    var m = d.getMonth() + 1;
    var day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
  }

  function timeStr(ts) {
    var d = ts instanceof Date ? ts : new Date(ts || Date.now());
    var h = d.getHours();
    var m = d.getMinutes();
    var s = d.getSeconds();
    return (h < 10 ? '0' + h : h) + ':' + (m < 10 ? '0' + m : m) + ':' + (s < 10 ? '0' + s : s);
  }

  root.Quant = {
    clamp: clamp,
    roundTo: roundTo,
    sma: sma,
    bollinger: bollinger,
    rsi: rsi,
    atr: atr,
    tdSequential: tdSequential,
    latest: latest,
    fee: fee,
    formatPrice: formatPrice,
    formatPct: formatPct,
    formatMoney: formatMoney,
    todayStr: todayStr,
    timeStr: timeStr
  };
})(window);
