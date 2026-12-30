(function () {
  'use strict';

  var Q = window.Quant;
  var KEYS = {
    settings: 'kc50_settings_v1',
    paper: 'kc50_paper_v1',
    grid: 'kc50_grid_v1',
    alerts: 'kc50_alerts_v1',
    kline: 'kc50_kline_cache_v1',
    kline120: 'kc50_kline120_cache_v1',
    quote: 'kc50_quote_cache_v1',
    trendPaper: 'kc50_trend_paper_v1',
    tdAlert: 'kc50_td_alert_v1',
    indexQuote: 'kc50_index_quote_v2',
    etfQuote: 'kc50_etf_quote_v2',
    watchlist: 'kc50_watchlist_v1',
    stockSelected: 'kc50_stock_selected_v1',
    stockQuotes: 'kc50_stock_quotes_v1',
    stockDetail: 'kc50_stock_detail_cache_v1'
  };

  var SIGNAL_INDEX = { key: 'kc50', code: '000688', name: '科创50', market: 'sh' };
  var WATCH_INDEXES = [
    SIGNAL_INDEX,
    { key: 'cyb', code: '399006', name: '创业板指', market: 'sz' },
    { key: 'sz', code: '399001', name: '深证成指', market: 'sz' },
    { key: 'sh', code: '000001', name: '上证指数', market: 'sh' }
  ];

  var REALTIME_POLL_MS = 5000;
  var DEFAULT_SETTINGS = {
    symbol: '588000',
    capital: 50000,
    notify: true,
    pollSec: 15,
    commission: 0.0003,
    minCommission: 5,
    slippage: 0.0005,
    dataMode: 'direct',
    proxyUrl: 'http://127.0.0.1:8765',
    keepScreenOn: false,
    trendMA: 20,
    trendSlope: 3,
    trendConfirm: true,
    trendAutoSim: true,
    bgMonitor: true
  };

  function loadJson(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {}
  }

  function normalizeSettings(raw) {
    var s = {};
    var k;
    for (k in DEFAULT_SETTINGS) s[k] = DEFAULT_SETTINGS[k];
    if (raw) {
      for (k in DEFAULT_SETTINGS) {
        if (raw[k] !== undefined) s[k] = raw[k];
      }
    }
    s.symbol = String(s.symbol || '588000').replace(/\D/g, '').slice(0, 6);
    if (s.symbol.length !== 6) s.symbol = '588000';
    s.capital = Math.max(1000, Number(s.capital) || 50000);
    s.pollSec = Math.round(Q.clamp(Number(s.pollSec) || 15, 5, 300));
    s.commission = Q.clamp(Number(s.commission) || 0, 0, 0.01);
    s.minCommission = 5;
    s.slippage = Q.clamp(Number(s.slippage) || 0, 0, 0.01);
    s.notify = s.notify !== false;
    s.keepScreenOn = s.keepScreenOn === true;
    s.dataMode = s.dataMode === 'proxy' ? 'proxy' : 'direct';
    s.proxyUrl = String(s.proxyUrl || 'http://127.0.0.1:8765').replace(/\/+$/, '');
    s.trendMA = Math.round(Q.clamp(Number(s.trendMA) || 20, 5, 60));
    s.trendSlope = Math.round(Q.clamp(Number(s.trendSlope) || 3, 1, 10));
    s.trendConfirm = s.trendConfirm !== false;
    s.trendAutoSim = s.trendAutoSim !== false;
    s.bgMonitor = s.bgMonitor !== false;
    return s;
  }

  var settings = normalizeSettings(loadJson(KEYS.settings, null));

  function newTrendPaper(capital, symbol) {
    return {
      initialCapital: capital,
      symbol: symbol,
      cash: capital,
      shares: 0,
      avgCost: 0,
      buyDate: '',
      realized: 0,
      trades: [],
      createdAt: Date.now()
    };
  }

  function normalizeTrendPaper(raw) {
    if (!raw || typeof raw.initialCapital !== 'number' || raw.symbol !== settings.symbol) {
      return newTrendPaper(settings.capital, settings.symbol);
    }
    raw.trades = Array.isArray(raw.trades) ? raw.trades : [];
    if (!raw.trades.length && !raw.shares && raw.initialCapital !== settings.capital) {
      return newTrendPaper(settings.capital, settings.symbol);
    }
    raw.cash = Number(raw.cash) || 0;
    raw.shares = Number(raw.shares) || 0;
    raw.avgCost = Number(raw.avgCost) || 0;
    raw.realized = Number(raw.realized) || 0;
    raw.buyDate = raw.buyDate || '';
    return raw;
  }

  var trendPaper = normalizeTrendPaper(loadJson(KEYS.trendPaper, null));
  var trendPending = null;

  var alerts = loadJson(KEYS.alerts, []);
  if (!Array.isArray(alerts)) alerts = [];
  var klineCache = loadJson(KEYS.kline, null);
  if (klineCache && klineCache.code !== SIGNAL_INDEX.code) klineCache = null;
  var kline120Cache = loadJson(KEYS.kline120, null);
  if (kline120Cache && kline120Cache.code !== SIGNAL_INDEX.code) kline120Cache = null;

  function loadIndexQuoteCache() {
    var raw = loadJson(KEYS.indexQuote, null);
    if (!raw || raw.code !== SIGNAL_INDEX.code || !raw.price) return null;
    raw.live = false;
    raw.time = raw.time ? new Date(raw.time) : new Date(raw.savedAt || Date.now());
    return raw;
  }

  function loadEtfQuoteCache() {
    var raw = loadJson(KEYS.etfQuote, null);
    if (!raw || raw.symbol !== settings.symbol || !raw.price) return null;
    raw.live = false;
    raw.time = raw.time ? new Date(raw.time) : new Date(raw.savedAt || Date.now());
    return raw;
  }

  var quote = loadIndexQuoteCache();
  var etfQuote = loadEtfQuoteCache();
  var bars = klineCache && Array.isArray(klineCache.bars) ? klineCache.bars : [];
  var bars120 = kline120Cache && Array.isArray(kline120Cache.bars) ? kline120Cache.bars : [];
  var indicators = null;
  var indicators120 = null;
  var lastKlineFetch = 0;
  var lastKline120Fetch = 0;
  var watchStates = {};
  for (var wi = 1; wi < WATCH_INDEXES.length; wi++) {
    watchStates[WATCH_INDEXES[wi].key] = {
      quote: null, bars: [], bars120: [], lastTry: 0, lastKline: 0, lastKline120: 0
    };
  }
  var stockStates = {};
  var stockQuoteCache = (function () {
    var raw = loadJson(KEYS.stockQuotes, null);
    return raw && raw.quotes && typeof raw.quotes === 'object' ? raw.quotes : {};
  })();
  function stockKeyOf(market, code) { return market + code; }
  function normalizeStockItem(raw) {
    if (!raw) return null;
    var market = raw.market === 'sh' || raw.market === 'sz' ? raw.market : '';
    var code = String(raw.code || '').replace(/\D/g, '').slice(0, 6);
    if (!market || code.length !== 6) return null;
    return { market: market, code: code, name: String(raw.name || code) };
  }
  function loadStockWatchlist() {
    var raw = loadJson(KEYS.watchlist, []);
    var out = [];
    if (!Array.isArray(raw)) return out;
    for (var i = 0; i < raw.length && out.length < 30; i++) {
      var item = normalizeStockItem(raw[i]);
      if (!item) continue;
      var key = stockKeyOf(item.market, item.code);
      var dup = false;
      for (var j = 0; j < out.length; j++) {
        if (stockKeyOf(out[j].market, out[j].code) === key) { dup = true; break; }
      }
      if (!dup) out.push(item);
    }
    return out;
  }
  function stockStateFor(item) {
    if (!item) return null;
    var key = stockKeyOf(item.market, item.code);
    var st = stockStates[key];
    if (!st) {
      var def = { key: key, market: item.market, code: item.code, name: item.name || item.code };
      var cached = stockQuoteCache[key];
      var q0 = null;
      if (cached && cached.price && cached.code === def.code) {
        q0 = {};
        for (var ck in cached) q0[ck] = cached[ck];
        q0.live = false;
        q0.time = q0.time ? new Date(q0.time) : new Date(q0.savedAt || Date.now());
      }
      st = {
        def: def, quote: q0, bars: [], bars120: [], indicators: null, td120: null,
        minute: null, minuteError: '',
        quoteSource: '', klineSource: '', klineError: '', kline120Error: '',
        lastQuoteTry: 0, lastKline: 0, lastKline120: 0, lastMinuteTry: 0
      };
      stockStates[key] = st;
    } else if (item.name && st.def.name === st.def.code) {
      st.def.name = item.name;
    }
    return st;
  }
  var watchlist = loadStockWatchlist();
  var selectedStockKey = String(loadJson(KEYS.stockSelected, '') || '');
  var stockDetailCache = loadJson(KEYS.stockDetail, null);
  var selValid = false;
  for (var si = 0; si < watchlist.length; si++) {
    if (stockKeyOf(watchlist[si].market, watchlist[si].code) === selectedStockKey) { selValid = true; break; }
  }
  if (!selValid) selectedStockKey = watchlist.length ? stockKeyOf(watchlist[0].market, watchlist[0].code) : '';
  for (var sj = 0; sj < watchlist.length; sj++) stockStateFor(watchlist[sj]);
  var selSt0 = selectedStockKey ? stockStates[selectedStockKey] : null;
  if (selSt0 && stockDetailCache && stockDetailCache.key === selectedStockKey) {
    if (Array.isArray(stockDetailCache.bars)) selSt0.bars = stockDetailCache.bars;
    if (Array.isArray(stockDetailCache.bars120)) selSt0.bars120 = stockDetailCache.bars120;
  }
  if (selSt0 && selSt0.bars.length) computeStockIndicatorsFor(selSt0);
  if (selSt0 && selSt0.bars120.length) computeStockTd120(selSt0);
  var stockSearchResults = [];
  var stockSearchMessage = '';
  var stockDetailOpen = false;
  var stockChartMode = 'kline';
  var CHART_MIN_BARS = 15;
  var CHART_MAX_BARS = 160;
  var stockChartCount = 0;
  var stockChartBack = 0;
  var stockChartGeom = null;
  var stockChartTouch = null;
  var stockChartDeferredRender = false;
  var chartLastTap = 0;
  var CHART_HOLD_MS = 240;
  var stockChartCross = null;
  var detailHistoryPushed = false;
  var watchLongPressKey = '';
  var watchPressTimer = null;
  var watchPressStart = null;
  var watchTouchActive = false;
  var suppressWatchClick = false;
  var busy = false;
  var timer = null;
  var currentTab = 'overview';
  var debugForceSignals = false;
  var toastTimer = null;

  function $(id) { return document.getElementById(id); }

  var el = {
    quoteName: $('quoteName'),
    marketStatus: $('marketStatus'),
    price: $('price'),
    change: $('change'),
    metaOpen: $('metaOpen'),
    metaHigh: $('metaHigh'),
    metaLow: $('metaLow'),
    metaVol: $('metaVol'),
    dataStatus: $('dataStatus'),
    signalCard: $('signalCard'),
    signalTitle: $('signalTitle'),
    signalSide: $('signalSide'),
    signalDesc: $('signalDesc'),
    signalReason: $('signalReason'),
    copyOrderBtn: $('copyOrderBtn'),
    overviewTrendBtn: $('overviewTrendBtn'),
    goTrendBtn: $('goTrendBtn'),
    modeBadge: $('modeBadge'),
    metricMa200: $('metricMa200'),
    metricMa60: $('metricMa60'),
    metricAtr: $('metricAtr'),
    metricRsi: $('metricRsi'),
    metricBoll: $('metricBoll'),
    metricMa20Overview: $('metricMa20Overview'),
    metricTdDaily: $('metricTdDaily'),
    metricTd120: $('metricTd120'),
    indicatorTime: $('indicatorTime'),
    chart: $('chart'),
    miniTotal: $('miniTotal'),
    miniReturn: $('miniReturn'),
    indexMarketList: $('indexMarketList'),
    stockSearchInput: $('stockSearchInput'),
    stockSearchBtn: $('stockSearchBtn'),
    stockSearchResults: $('stockSearchResults'),
    stockWatchCount: $('stockWatchCount'),
    stockWatchList: $('stockWatchList'),
    stockDetailTitle: $('stockDetailTitle'),
    stockDetailCode: $('stockDetailCode'),
    stockDetailBody: $('stockDetailBody'),
    stockDetailPage: $('stockDetailPage'),
    stockDetailScroll: $('stockDetailScroll'),
    stockBackBtn: $('stockBackBtn'),
    notifyToggle: $('notifyToggle'),
    alertCount: $('alertCount'),
    alertList: $('alertList'),
    setSymbol: $('setSymbol'),
    setCapital: $('setCapital'),
    setCommission: $('setCommission'),
    setSlippage: $('setSlippage'),
    setDataMode: $('setDataMode'),
    setProxyUrl: $('setProxyUrl'),
    setKeepScreen: $('setKeepScreen'),
    setTrendMA: $('setTrendMA'),
    setTrendSlope: $('setTrendSlope'),
    setTrendConfirm: $('setTrendConfirm'),
    setTrendAutoSim: $('setTrendAutoSim'),
    setBgMonitor: $('setBgMonitor'),
    bgMonitorStatus: $('bgMonitorStatus'),
    trendSignalCard: $('trendSignalCard'),
    trendSignalTitle: $('trendSignalTitle'),
    trendSignalSide: $('trendSignalSide'),
    trendSignalDesc: $('trendSignalDesc'),
    trendSignalReason: $('trendSignalReason'),
    trendCopyBtn: $('trendCopyBtn'),
    trendSimBtn: $('trendSimBtn'),
    trendManualBuyBtn: $('trendManualBuyBtn'),
    trendManualSellBtn: $('trendManualSellBtn'),
    orderSheet: $('orderSheet'),
    copySheetBtn: $('copySheetBtn'),
    sheetBrokerBtn: $('sheetBrokerBtn'),
    trendBrokerBtn: $('trendBrokerBtn'),
    trendBrokerOrderBtn: $('trendBrokerOrderBtn'),
    trendTime: $('trendTime'),
    trendPrice: $('trendPrice'),
    trendMa20: $('trendMa20'),
    trendSlope: $('trendSlope'),
    trendDeviation: $('trendDeviation'),
    trendTdDaily: $('trendTdDaily'),
    trendTd120: $('trendTd120'),
    trendConfirmNote: $('trendConfirmNote'),
    trendPaperMode: $('trendPaperMode'),
    trendTotal: $('trendTotal'),
    trendReturn: $('trendReturn'),
    trendCash: $('trendCash'),
    trendMarketValue: $('trendMarketValue'),
    trendShares: $('trendShares'),
    trendAvgCost: $('trendAvgCost'),
    trendPositionNote: $('trendPositionNote'),
    trendTradeList: $('trendTradeList'),
    toast: $('toast')
  };

  function showToast(text) {
    if (!el.toast) return;
    el.toast.textContent = text;
    el.toast.classList.add('show');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      el.toast.classList.remove('show');
    }, 2200);
  }

  function setDataStatus(text, isError) {
    el.dataStatus.textContent = text;
    el.dataStatus.style.color = isError ? '#F59E0B' : '#5F6B80';
  }

  function isTradingTime() {
    var d = new Date();
    var day = d.getDay();
    if (day === 0 || day === 6) return false;
    var mins = d.getHours() * 60 + d.getMinutes();
    return (mins >= 570 && mins <= 690) || (mins >= 780 && mins <= 900);
  }

  function autoSimLabel() {
    return settings.trendAutoSim ? '趋势模拟 · 自动成交' : '趋势模拟 · 手动确认';
  }

  function maSlopeInfo(price, dailyBars, period, slopeDays) {
    if (!price || !dailyBars || !dailyBars.length) return null;
    var closes = [];
    for (var i = 0; i < dailyBars.length; i++) closes.push(dailyBars[i].close);
    var ma = Q.sma(closes, period);
    var idx = ma.length - 1;
    var prevIdx = idx - slopeDays;
    if (prevIdx < 0) return null;
    var maNow = ma[idx];
    var maPrev = ma[prevIdx];
    if (maNow === null || maPrev === null || !isFinite(maNow) || !isFinite(maPrev)) return null;
    var slopeUp = maNow > maPrev;
    return {
      price: price,
      ma: maNow,
      maPrev: maPrev,
      slopeUp: slopeUp,
      deviation: (price - maNow) / maNow * 100,
      buy: price > maNow && slopeUp,
      sell: price < maNow
    };
  }

  function trendSignalInfo() {
    if (!quote || !quote.price) return null;
    return maSlopeInfo(quote.price, bars, settings.trendMA, settings.trendSlope);
  }

  function etfPrice() {
    return etfQuote && etfQuote.price ? etfQuote.price : 0;
  }

  function isTrendConfirmTime() {
    if (!isTradingTime()) return true;
    var d = new Date();
    return d.getHours() * 60 + d.getMinutes() >= 890;
  }

  function trendOrderText(side, shares, price) {
    return '科创50ETF ' + settings.symbol + ' ' + (side === 'buy' ? '买入' : '卖出') +
      ' ' + shares + '股 参考价 ' + Q.formatPrice(price) + '（依据：科创50指数000688 日线MA20趋势）';
  }

  function trendOrderSheetText() {
    var info = trendSignalInfo();
    if (!info || !quote || !quote.price) return '';
    var pending = trendPending && !trendPending.executed ? trendPending : null;
    var holding = trendPaper.shares > 0;
    var etfP = etfPrice();
    var etfPx = etfP > 0 ? Q.formatPrice(etfP) : '--';
    var buyShares = etfP > 0
      ? Math.floor(trendPaper.cash / (etfP * (1 + settings.slippage)) / 100) * 100 : 0;
    var maText = Q.formatPrice(info.ma);
    var slopeText = info.slopeUp ? '向上' : '走平/向下';
    var lines = [];
    lines.push('【科创50趋势助手】今日挂单清单 ' + Q.todayStr());
    lines.push('信号指数：科创50指数 000688（趋势/九转以它为准）');
    lines.push('买入标的：科创50ETF ' + settings.symbol +
      (etfQuote && etfQuote.name ? ' ' + etfQuote.name : '') +
      (etfP > 0 ? '，现价 ' + Q.formatPrice(etfP) : ''));
    lines.push('指数现价：' + Q.formatPrice(info.price) + '（' + Q.formatPct(quote.changePct) + '）');
    lines.push('日线MA20（指数）：' + maText + '（' + settings.trendSlope + '日前 ' +
      Q.formatPrice(info.maPrev) + '），斜率' + slopeText);
    if (pending && pending.side === 'buy') {
      lines.push('状态：买入信号待确认');
      lines.push('买入：' + pending.shares + ' 股，ETF参考价 ' + etfPx + '（指数站上MA20，等14:50后确认）');
    } else if (pending && pending.side === 'sell') {
      lines.push('状态：卖出信号待确认');
      lines.push('卖出：' + pending.shares + ' 股，ETF参考价 ' + etfPx + '（指数跌破MA20，等14:50后确认）');
    } else if (holding) {
      lines.push('状态：持仓 ' + trendPaper.shares + ' 股');
      lines.push('卖出：' + trendPaper.shares + ' 股，ETF参考价 ' + etfPx + '（指数收盘跌破MA20卖出）');
    } else if (info.buy) {
      lines.push('状态：满足买入条件，等14:50确认');
      lines.push('买入：' + buyShares + ' 股（全仓），ETF参考价 ' + etfPx + '（指数已站上MA20且斜率向上）');
    } else if (info.slopeUp) {
      lines.push('状态：空仓等待');
      lines.push('买入：' + buyShares + ' 股（全仓），ETF参考价 ' + etfPx + '（指数站上MA20且MA20向上时）');
    } else {
      lines.push('状态：空仓等待（MA20斜率' + slopeText + '，暂不挂单）');
      lines.push('买入：需指数收盘站上 ' + maText + ' 且 MA20 转为向上，当前不触发');
    }
    lines.push('参考：九转 日线' + tdShort(dailyTdCounts()) + ' · 120分' + tdShort(m120TdCounts()) +
      '（仅提示，不入买卖）');
    lines.push('说明：14:50后确认，盘中穿越不作数；T+1；仅供参考，请手动在汇金谷填写。');
    return lines.join('\n');
  }

  function executeTrendBuy(price, reason) {
    if (!(price > 0)) return false;
    var fill = price * (1 + settings.slippage);
    var shares = Math.floor(trendPaper.cash / fill / 100) * 100;
    if (shares < 100) return false;
    var amount = shares * fill;
    var f = Q.fee(amount, settings.commission, settings.minCommission);
    if (trendPaper.cash < amount + f) return false;
    trendPaper.cash -= amount + f;
    trendPaper.shares = shares;
    trendPaper.avgCost = (amount + f) / shares;
    trendPaper.buyDate = Q.todayStr();
    trendPaper.trades.unshift({
      time: Date.now(), side: '买入', shares: shares, price: fill,
      amount: amount, fee: f, reason: reason
    });
    saveJson(KEYS.trendPaper, trendPaper);
    return true;
  }

  function executeTrendSell(price, reason, skipT1) {
    if (!(price > 0)) return false;
    if (trendPaper.shares <= 0) return false;
    if (!skipT1 && trendPaper.buyDate >= Q.todayStr()) return false;
    var fill = price * (1 - settings.slippage);
    var amount = trendPaper.shares * fill;
    var f = Q.fee(amount, settings.commission, settings.minCommission);
    trendPaper.cash += amount - f;
    trendPaper.realized += amount - f - trendPaper.shares * trendPaper.avgCost;
    trendPaper.trades.unshift({
      time: Date.now(), side: '卖出', shares: trendPaper.shares, price: fill,
      amount: amount, fee: f, reason: reason
    });
    trendPaper.shares = 0;
    trendPaper.avgCost = 0;
    trendPaper.buyDate = '';
    saveJson(KEYS.trendPaper, trendPaper);
    return true;
  }

  function onTrendTick() {
    if (!quote || !quote.live || !quote.price) return;
    if (!isTradingTime() && !debugForceSignals) return;
    var info = trendSignalInfo();
    if (!info) return;
    var inMarket = trendPaper.shares > 0;
    var execP = etfPrice();

    if (trendPending && settings.trendAutoSim && !trendPending.executed) {
      var retry = trendPending.side === 'buy'
        ? executeTrendBuy(execP, 'MA20趋势买入')
        : executeTrendSell(execP, 'MA20趋势卖出');
      if (retry) {
        trendPending = null;
        addAlert('info', '趋势模拟成交', '已按日线MA20趋势模拟成交（ETF 参考价 ' + Q.formatPrice(execP) + '）。');
        renderTrend();
      }
      return;
    }

    if (settings.trendConfirm && !isTrendConfirmTime()) {
      trendPending = null;
      return;
    }

    var action = null;
    if (!inMarket && info.buy) action = 'buy';
    else if (inMarket && info.sell) action = 'sell';
    if (!action) {
      trendPending = null;
      return;
    }
    if (!(execP > 0)) {
      addAlert('warn', 'ETF行情未就绪', '科创50ETF ' + settings.symbol + ' 行情缺失，暂不能模拟成交。');
      return;
    }
    if (trendPending && trendPending.side === action) {
      trendPending.price = info.price;
      trendPending.ma = info.ma;
      trendPending.maPrev = info.maPrev;
      trendPending.execPrice = execP;
      return;
    }

    var shares = action === 'buy'
      ? Math.floor(trendPaper.cash / (execP * (1 + settings.slippage)) / 100) * 100
      : trendPaper.shares;
    var order = {
      side: action,
      price: info.price,
      execPrice: execP,
      ma: info.ma,
      maPrev: info.maPrev,
      shares: shares,
      text: trendOrderText(action, shares, execP),
      ts: Date.now(),
      executed: false
    };
    trendPending = order;
    var text = '科创50指数 ' + Q.formatPrice(info.price) + (action === 'buy' ? ' > ' : ' < ') +
      'MA20 ' + Q.formatPrice(info.ma) + '；MA20 ' + (info.slopeUp ? '向上' : '走平/向下') +
      '（' + Q.formatPrice(info.maPrev) + '→' + Q.formatPrice(info.ma) + '）';

    if (settings.trendAutoSim) {
      var ok = action === 'buy'
        ? executeTrendBuy(execP, 'MA20趋势买入')
        : executeTrendSell(execP, 'MA20趋势卖出');
      if (ok) {
        order.executed = true;
        trendPending = null;
        addAlert(action === 'buy' ? 'buy' : 'sell',
          action === 'buy' ? '趋势买入' : '趋势卖出',
          text + '；已模拟' + (action === 'buy' ? '买入 ' : '卖出 ') + shares +
          ' 股（科创50ETF ' + settings.symbol + ' 参考价 ' + Q.formatPrice(execP) + '）。实盘请手动下单。',
          order);
      } else {
        addAlert('warn', '趋势模拟成交失败',
          action === 'sell' ? 'T+1 或持仓不足，暂不能卖出。' : '现金不足 100 股，暂不能买入。');
      }
    } else {
      addAlert(action === 'buy' ? 'buy' : 'sell',
        action === 'buy' ? '趋势买入信号' : '趋势卖出信号',
        text + '；建议' + (action === 'buy' ? '买入 ' : '卖出 ') + shares +
        ' 股（科创50ETF ' + settings.symbol + ' 参考价 ' + Q.formatPrice(execP) + '）。实盘请手动下单。', order);
    }
    renderTrend();
  }

  function renderTrend() {
    var info = trendSignalInfo();
    if (!info) {
      el.trendSignalCard.className = 'card signal-card wait';
      el.trendSignalTitle.className = 'signal-title wait';
      el.trendSignalTitle.textContent = '加载中';
      el.trendSignalDesc.textContent = '正在计算日线 MA20 趋势...';
      el.trendSignalSide.textContent = 'MA20 + 斜率';
      el.trendSignalReason.textContent = '';
      el.trendCopyBtn.disabled = true;
      el.trendSimBtn.disabled = true;
      el.trendPrice.textContent = '--';
      el.trendMa20.textContent = '--';
      el.trendSlope.textContent = '--';
      el.trendDeviation.textContent = '--';
      el.trendTdDaily.textContent = tdLabel(dailyTdCounts());
      el.trendTdDaily.style.color = tdColor(dailyTdCounts());
      el.trendTd120.textContent = tdLabel(m120TdCounts());
      el.trendTd120.style.color = tdColor(m120TdCounts());
    } else {
      var inMarket = trendPaper.shares > 0;
      var pending = trendPending;
      var confirmTime = !settings.trendConfirm || isTrendConfirmTime();
      el.trendPrice.textContent = Q.formatPrice(info.price);
      el.trendMa20.textContent = Q.formatPrice(info.ma);
      el.trendSlope.textContent = info.slopeUp ? '向上' : '走平/向下';
      el.trendSlope.style.color = info.slopeUp ? '#22C55E' : '#F59E0B';
      el.trendDeviation.textContent = Q.formatPct(info.deviation);
      el.trendDeviation.style.color = info.deviation >= 0 ? '#EF4444' : '#22C55E';

      if (pending && !pending.executed) {
        el.trendSignalCard.className = 'card signal-card ' + (pending.side === 'buy' ? 'buy' : 'sell');
        el.trendSignalTitle.className = 'signal-title ' + (pending.side === 'buy' ? 'buy' : 'sell');
        el.trendSignalTitle.textContent = pending.side === 'buy' ? '趋势买入信号' : '趋势卖出信号';
        el.trendSignalDesc.textContent = (pending.side === 'buy' ? '现价 ' : '现价 ') +
          Q.formatPrice(info.price) + (pending.side === 'buy' ? ' > ' : ' < ') +
          'MA20 ' + Q.formatPrice(info.ma) + '；MA20 ' + (info.slopeUp ? '向上' : '走平/向下') +
          '。建议' + (pending.side === 'buy' ? '买入 ' : '卖出 ') + pending.shares + ' 股。';
        el.trendSignalSide.textContent = settings.trendAutoSim ? '模拟成交失败待重试' : '待手动确认';
        el.trendSignalReason.textContent = 'MA20 ' + Q.formatPrice(info.ma) +
          ' · 偏离 ' + Q.formatPct(info.deviation) + ' · 全仓 · T+1';
        el.trendCopyBtn.disabled = false;
        el.trendSimBtn.disabled = settings.trendAutoSim;
      } else if (inMarket) {
        el.trendSignalCard.className = 'card signal-card buy';
        el.trendSignalTitle.className = 'signal-title buy';
        el.trendSignalTitle.textContent = '持有';
        el.trendSignalDesc.textContent = info.sell
          ? '现价跌破 MA20，等待收盘确认卖出。'
          : '现价 ' + Q.formatPrice(info.price) + ' 在 MA20 ' + Q.formatPrice(info.ma) +
            ' 上方，趋势持有。';
        el.trendSignalSide.textContent = '趋势多单';
        el.trendSignalReason.textContent = 'MA20 ' + Q.formatPrice(info.ma) +
          ' · ' + (info.slopeUp ? '斜率向上' : '斜率走平') + ' · 跌破MA20卖出 · T+1';
        el.trendCopyBtn.disabled = true;
        el.trendSimBtn.disabled = true;
      } else {
        el.trendSignalCard.className = 'card signal-card wait';
        el.trendSignalTitle.className = 'signal-title wait';
        el.trendSignalTitle.textContent = info.buy && !confirmTime ? '盘中参考' : '空仓';
        el.trendSignalDesc.textContent = info.buy
          ? (confirmTime ? '满足买入条件，等待下一次确认。' :
            '现价站上 MA20 且 MA20 向上，14:50 后确认买入。')
          : '现价 ' + Q.formatPrice(info.price) + ' 在 MA20 ' + Q.formatPrice(info.ma) +
            ' 下方，等待收盘站上 MA20 且 MA20 向上。';
        el.trendSignalSide.textContent = info.buy && !confirmTime ? '盘中参考' : '趋势空仓';
        el.trendSignalReason.textContent = 'MA20 ' + Q.formatPrice(info.ma) +
          ' · ' + (info.slopeUp ? '斜率向上' : '斜率走平/向下') + ' · 全仓 · T+1';
        el.trendCopyBtn.disabled = true;
        el.trendSimBtn.disabled = true;
      }
    }

    el.trendBrokerOrderBtn.disabled = el.trendCopyBtn.disabled;

    var canTradeNow = isTradingTime();
    el.trendManualBuyBtn.disabled = !canTradeNow;
    el.trendManualSellBtn.disabled = !canTradeNow;
    if (!canTradeNow) el.trendSimBtn.disabled = true;
    el.trendTime.textContent = '科创50指数 000688 · 日线';

    var trendTdDaily = dailyTdCounts();
    var trendTd120 = m120TdCounts();
    el.trendTdDaily.textContent = tdLabel(trendTdDaily);
    el.trendTdDaily.style.color = tdColor(trendTdDaily);
    el.trendTd120.textContent = tdLabel(trendTd120);
    el.trendTd120.style.color = tdColor(trendTd120);
    if (info && el.trendSignalReason.textContent) {
      el.trendSignalReason.textContent += ' · 指数000688 · 日线' + tdShort(trendTdDaily) +
        ' · 120分' + tdShort(trendTd120);
    }

    el.trendConfirmNote.textContent = (settings.trendConfirm
      ? '14:50 后确认，避免盘中假突破；回测按收盘价，T+1。'
      : '盘中价穿越 MA20 即触发；T+1。') +
      (canTradeNow ? '' : ' 当前非交易时间：模拟盘不可买卖。');

    var price = etfPrice();
    var total = trendPaper.cash + trendPaper.shares * price;
    var returnPct = trendPaper.initialCapital ? (total - trendPaper.initialCapital) / trendPaper.initialCapital * 100 : 0;
    el.trendPaperMode.textContent = '初始资金 ¥' + Q.formatMoney(trendPaper.initialCapital) +
      ' · 全仓 · 标的 ' + settings.symbol + 'ETF';
    el.trendTotal.textContent = '¥' + Q.formatMoney(total);
    el.trendReturn.textContent = '总收益 ' + Q.formatPct(returnPct) +
      '（' + (total - trendPaper.initialCapital >= 0 ? '+' : '') +
      Q.formatMoney(total - trendPaper.initialCapital) + '）';
    el.trendReturn.style.color = returnPct > 0 ? '#EF4444' : (returnPct < 0 ? '#22C55E' : '#8A93A6');
    el.trendCash.textContent = '¥' + Q.formatMoney(trendPaper.cash);
    el.trendMarketValue.textContent = '¥' + Q.formatMoney(trendPaper.shares * price);
    el.trendShares.textContent = trendPaper.shares + ' 股';
    el.trendAvgCost.textContent = trendPaper.shares ? Q.formatPrice(trendPaper.avgCost) : '--';
    el.trendPositionNote.textContent = trendPaper.shares > 0
      ? '持仓 ' + trendPaper.shares + ' 股（科创50ETF ' + settings.symbol + '），买入日 ' + trendPaper.buyDate +
        '；科创50指数收盘跌破 MA20 卖出，T+1。'
      : '空仓中；科创50指数 000688 收盘站上 MA20 且 MA20 向上时买入，按科创50ETF ' +
        settings.symbol + ' 现价模拟成交。';

    var tradesHtml = '';
    if (!trendPaper.trades.length) {
      tradesHtml = '<div class="empty-list">暂无趋势模拟成交</div>';
    } else {
      var limit = Math.min(30, trendPaper.trades.length);
      for (var i = 0; i < limit; i++) {
        var trade = trendPaper.trades[i];
        var tagClass = trade.side === '买入' ? 'buy' : 'sell';
        tradesHtml += '<div class="list-row"><div class="time">' + Q.timeStr(trade.time) +
          '</div><div class="body"><span class="tag ' + tagClass + '">' + trade.side +
          '</span><b>' + trade.shares + ' 股 @ ' + Q.formatPrice(trade.price) + '</b><br>' +
          trade.reason + '<br><span class="tiny">成交额 ¥' + Q.formatMoney(trade.amount) +
          ' · 手续费 ¥' + Q.formatMoney(trade.fee) + '</span></div></div>';
      }
    }
    el.trendTradeList.innerHTML = tradesHtml;

    var sheet = trendOrderSheetText();
    el.orderSheet.textContent = sheet || '--';
    el.copySheetBtn.disabled = !sheet;
    el.sheetBrokerBtn.disabled = !sheet;
  }

  function resetTrendPaper() {
    if (!window.confirm('重置趋势模拟盘？现金、持仓和成交记录都会清空。')) return;
    trendPaper = newTrendPaper(settings.capital, settings.symbol);
    trendPending = null;
    saveJson(KEYS.trendPaper, trendPaper);
    addAlert('info', '趋势模拟盘已重置', '初始资金 ¥' + Q.formatMoney(settings.capital) + '。');
    syncNativeMonitor();
    renderAll();
  }

  function manualTrendBuy() {
    if (!isTradingTime()) {
      showToast('非交易时间，不能模拟买入');
      return;
    }
    var price = etfPrice();
    if (!price) {
      showToast('暂无科创50ETF行情，请等待刷新');
      return;
    }
    if (trendPaper.shares > 0) {
      showToast('已持仓 ' + trendPaper.shares + ' 股，先卖出再买');
      return;
    }
    if (!executeTrendBuy(price, '手动买入')) {
      showToast('现金不足 100 股');
      return;
    }
    var trade = trendPaper.trades[0];
    trendPending = null;
    addAlert('info', '手动模拟买入', '已按科创50ETF ' + settings.symbol + ' 参考价 ' +
      Q.formatPrice(trade.price) + ' 买入 ' + trade.shares + ' 股（成交额 ¥' +
      Q.formatMoney(trade.amount) + '）。');
    syncNativeMonitor();
    renderAll();
    showToast('已手动买入 ' + trade.shares + ' 股');
  }

  function manualTrendSell() {
    if (!isTradingTime()) {
      showToast('非交易时间，不能模拟卖出');
      return;
    }
    var price = etfPrice();
    if (!price) {
      showToast('暂无科创50ETF行情，请等待刷新');
      return;
    }
    if (trendPaper.shares <= 0) {
      showToast('当前没有持仓');
      return;
    }
    var shares = trendPaper.shares;
    if (!executeTrendSell(price, '手动卖出', true)) {
      showToast('持仓不足，暂不能卖出');
      return;
    }
    var trade = trendPaper.trades[0];
    trendPending = null;
    addAlert('info', '手动模拟卖出', '已按科创50ETF ' + settings.symbol + ' 参考价 ' +
      Q.formatPrice(trade.price) + ' 卖出 ' + shares + ' 股（成交额 ¥' +
      Q.formatMoney(trade.amount) + '）。');
    syncNativeMonitor();
    renderAll();
    showToast('已手动卖出 ' + shares + ' 股');
  }

  function simulateTrendPending() {
    if (!trendPending || trendPending.executed) return;
    if (!isTradingTime()) {
      showToast('非交易时间，不能模拟成交');
      return;
    }
    var execP = etfPrice();
    if (!execP) {
      showToast('暂无科创50ETF行情，请等待刷新');
      return;
    }
    var ok = trendPending.side === 'buy'
      ? executeTrendBuy(execP, 'MA20趋势买入')
      : executeTrendSell(execP, 'MA20趋势卖出');
    if (!ok) {
      showToast(trendPending.side === 'sell' ? 'T+1 或持仓不足，暂不能卖出' : '现金不足 100 股');
      return;
    }
    trendPending = null;
    addAlert('info', '趋势模拟成交', '已按日线 MA20 趋势模拟成交（ETF 参考价 ' + Q.formatPrice(execP) + '）。');
    syncNativeMonitor();
    renderAll();
    showToast('已模拟成交');
  }

  function addAlert(type, title, message, order) {
    if (alerts.length) {
      var first = alerts[0];
      if (first.title === title && first.message === message && Date.now() - first.time < 20000) {
        return;
      }
    }
    alerts.unshift({
      time: Date.now(),
      type: type,
      title: title,
      message: message,
      orderText: order ? order.text : ''
    });
    if (alerts.length > 100) alerts = alerts.slice(0, 100);
    saveJson(KEYS.alerts, alerts);
    renderAlerts();
    if (type === 'buy' || type === 'sell' || type === 'warn') {
      var fullTitle = '科创50 · ' + title;
      if (settings.notify && window.AndroidBridge) {
        try {
          if ((type === 'buy' || type === 'sell') && window.AndroidBridge.startAlarm) {
            window.AndroidBridge.startAlarm(fullTitle, message);
          } else if (window.AndroidBridge.notifyAlert) {
            window.AndroidBridge.notifyAlert(fullTitle, message);
          }
        } catch (e) {}
      }
      showToast(title + '：' + message.split('；')[0]);
    }
    if (type === 'buy' || type === 'sell') syncNativeMonitor();
  }

  function bridgeCopy(text) {
    if (window.AndroidBridge && window.AndroidBridge.copyText) {
      try {
        window.AndroidBridge.copyText(text);
        return;
      } catch (e) {}
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast('已复制下单信息');
      }).catch(function () {
        showToast('复制失败，请手动记录');
      });
      return;
    }
    showToast('复制失败，请手动记录');
  }

  function applyKeepScreen() {
    if (window.AndroidBridge && window.AndroidBridge.setKeepScreenOn) {
      try {
        window.AndroidBridge.setKeepScreenOn(settings.keepScreenOn === true);
      } catch (e) {}
    }
  }

  function lastAlertTs(type) {
    for (var i = 0; i < alerts.length; i++) {
      if (alerts[i].type === type && alerts[i].time) return alerts[i].time;
    }
    return 0;
  }

  function monitorState() {
    return {
      enabled: settings.bgMonitor === true && settings.notify === true,
      pollSec: Math.max(30, Math.round(settings.pollSec || 30)),
      symbol: settings.symbol,
      signalSymbol: SIGNAL_INDEX.code,
      signalMarket: SIGNAL_INDEX.market,
      maPeriod: settings.trendMA,
      slopeDays: settings.trendSlope,
      confirm: settings.trendConfirm === true,
      holding: trendPaper.shares > 0,
      lastBuyTs: lastAlertTs('buy'),
      lastSellTs: lastAlertTs('sell')
    };
  }

  function syncNativeMonitor() {
    if (!window.AndroidBridge || !window.AndroidBridge.syncMonitor) return;
    try {
      window.AndroidBridge.syncMonitor(JSON.stringify(monitorState()));
    } catch (e) {}
  }

  function mergeNativeMonitorEvents() {
    if (!window.AndroidBridge || !window.AndroidBridge.pullMonitorEvents) return;
    var raw = '';
    try {
      raw = window.AndroidBridge.pullMonitorEvents();
    } catch (e) {
      return;
    }
    if (!raw) return;
    var events = null;
    try {
      events = JSON.parse(raw);
    } catch (e) {
      return;
    }
    if (!events || !events.length) return;
    var changed = false;
    for (var i = 0; i < events.length; i++) {
      var ev = events[i] || {};
      var time = Number(ev.time) || Date.now();
      var title = String(ev.title || '后台提醒');
      var message = String(ev.message || '');
      var dup = false;
      for (var j = 0; j < alerts.length; j++) {
        if (alerts[j].title === title && Math.abs((alerts[j].time || 0) - time) < 120000) {
          dup = true;
          break;
        }
      }
      if (dup) continue;
      alerts.push({
        time: time,
        type: ev.type === 'buy' || ev.type === 'sell' ? ev.type : 'info',
        title: title,
        message: message,
        orderText: ''
      });
      changed = true;
    }
    if (changed) {
      alerts.sort(function (a, b) { return (b.time || 0) - (a.time || 0); });
      if (alerts.length > 100) alerts = alerts.slice(0, 100);
      saveJson(KEYS.alerts, alerts);
    }
  }

  function openBrokerApp() {
    if (!window.AndroidBridge || !window.AndroidBridge.openBrokerApp) {
      showToast('当前环境不支持打开券商App');
      return false;
    }
    var ok = false;
    try {
      ok = window.AndroidBridge.openBrokerApp() === true;
    } catch (e) {}
    if (!ok) showToast('未找到浙商汇金谷，请先安装');
    return ok;
  }

  function copyOrderAndOpenBroker() {
    var text = trendPending && trendPending.text ? trendPending.text : '';
    if (text) bridgeCopy(text);
    var opened = openBrokerApp();
    if (opened && text) showToast('已复制下单信息，正在打开汇金谷');
  }

  function requestBatteryExemption() {
    if (!window.AndroidBridge || !window.AndroidBridge.requestIgnoreBatteryOptimizations) {
      showToast('当前环境不支持电池优化设置');
      return;
    }
    var ok = false;
    try {
      ok = window.AndroidBridge.requestIgnoreBatteryOptimizations() === true;
    } catch (e) {}
    showToast(ok ? '如弹出系统提示，请选择“允许”' : '请在系统设置中允许后台运行');
  }

  function renderMonitorStatus() {
    if (!el.bgMonitorStatus) return;
    if (!window.AndroidBridge || !window.AndroidBridge.monitorStatus) {
      el.bgMonitorStatus.textContent = '后台监控：当前环境不支持（仅网页预览）';
      return;
    }
    var raw = '';
    try {
      raw = window.AndroidBridge.monitorStatus();
    } catch (e) {}
    var st = null;
    try {
      st = raw ? JSON.parse(raw) : null;
    } catch (e) {}
    if (!st) {
      el.bgMonitorStatus.textContent = '后台监控：--';
      return;
    }
    if (!st.enabled) {
      el.bgMonitorStatus.textContent = '后台监控：已关闭';
      return;
    }
    var text = '后台监控：' + (st.running ? '运行中' : '未运行');
    if (st.lastCheck) text += ' · 最近检查 ' + Q.timeStr(st.lastCheck);
    if (st.lastText) text += ' · ' + st.lastText;
    if (st.retrying) text += ' · 网络波动，重试中';
    el.bgMonitorStatus.textContent = text;
  }


  function fetchJson(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timeout = window.setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('timeout'));
      }, timeoutMs || 8000);
      fetch(url, { cache: 'no-store' }).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      }).then(function (json) {
        if (done) return;
        done = true;
        window.clearTimeout(timeout);
        resolve(json);
      }).catch(function (err) {
        if (done) return;
        done = true;
        window.clearTimeout(timeout);
        reject(err);
      });
    });
  }

  function fetchText(url, timeoutMs, charset) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timeout = window.setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('timeout'));
      }, timeoutMs || 8000);
      fetch(url, { cache: 'no-store' }).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.arrayBuffer();
      }).then(function (buf) {
        if (done) return;
        done = true;
        window.clearTimeout(timeout);
        var text = '';
        try {
          text = new TextDecoder(charset || 'utf-8').decode(buf);
        } catch (e) {
          var bytes = new Uint8Array(buf);
          for (var i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
        }
        resolve(text);
      }).catch(function (err) {
        if (done) return;
        done = true;
        window.clearTimeout(timeout);
        reject(err);
      });
    });
  }

  function marketSymbol(symbol) {
    return (/^[569]/.test(symbol) ? 'sh' : 'sz') + symbol;
  }

  function etfDef() {
    return { key: 'etf', code: settings.symbol, market: /^[569]/.test(settings.symbol) ? 'sh' : 'sz' };
  }

  function secidFor(def) {
    return (def.market === 'sh' ? '1.' : '0.') + def.code;
  }

  function tencentCodeFor(def) {
    return def.market + def.code;
  }

  function eastmoneyQuoteUrlFor(def) {
    return 'https://push2.eastmoney.com/api/qt/stock/get?secid=' + secidFor(def) +
      '&fields=f43,f44,f45,f46,f47,f48,f57,f58,f59,f60,f86,f169,f170';
  }

  function eastmoneyKlineUrlFor(def, klt) {
    return 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + secidFor(def) +
      '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58&klt=' + klt +
      '&fqt=1&end=20500101&lmt=640';
  }

  function tencentQuoteUrlFor(def) {
    return 'https://qt.gtimg.cn/q=' + tencentCodeFor(def);
  }

  function tencentDayKlineUrlFor(def) {
    return 'https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=' +
      tencentCodeFor(def) + ',day,,,640,qfq';
  }

  function tencent120KlineUrlFor(def) {
    return 'https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=' +
      tencentCodeFor(def) + ',m120,,320';
  }

  function proxyUrl(kind, def) {
    var base = settings.proxyUrl.replace(/\/+$/, '');
    if (kind === 'quote') return base + '/quote?secid=' + secidFor(def);
    return base + '/kline?secid=' + secidFor(def) + '&lmt=320';
  }

  function fetchFromSources(sources) {
    var lastError = null;
    var index = 0;
    function next() {
      if (index >= sources.length) return Promise.reject(lastError || new Error('网络错误'));
      var src = sources[index++];
      var request = src.text
        ? fetchText(src.url, 8000, src.charset)
        : fetchJson(src.url, 8000);
      return request.then(function (data) {
        var parsed = src.parse(data);
        parsed.fromProxy = !!src.proxy;
        parsed.source = src.source;
        return parsed;
      }).catch(function (err) {
        lastError = err;
        return next();
      });
    }
    return next();
  }

  function quoteSourcesFor(def) {
    var list = [];
    if (settings.dataMode === 'proxy') {
      list.push({
        url: proxyUrl('quote', def), proxy: true, source: '本地代理',
        parse: function (json) { return parseQuote(json, def); }
      });
      return list;
    }
    list.push({
      url: tencentQuoteUrlFor(def), text: true, charset: 'gbk', source: '腾讯行情',
      parse: function (text) { return parseTencentQuote(text, def); }
    });
    list.push({
      url: eastmoneyQuoteUrlFor(def), source: '东方财富',
      parse: function (json) { return parseQuote(json, def); }
    });
    if (settings.proxyUrl) {
      list.push({
        url: proxyUrl('quote', def), proxy: true, source: '本地代理',
        parse: function (json) { return parseQuote(json, def); }
      });
    }
    return list;
  }

  function klineSourcesFor(def) {
    var list = [];
    if (settings.dataMode === 'proxy') {
      list.push({ url: proxyUrl('kline', def), proxy: true, parse: parseKline, source: '本地代理' });
      return list;
    }
    list.push({
      url: tencentDayKlineUrlFor(def), source: '腾讯行情',
      parse: function (json) { return parseTencentDayKline(json, def); }
    });
    list.push({ url: eastmoneyKlineUrlFor(def, 101), parse: parseKline, source: '东方财富' });
    if (settings.proxyUrl) {
      list.push({ url: proxyUrl('kline', def), proxy: true, parse: parseKline, source: '本地代理' });
    }
    return list;
  }

  function kline120SourcesFor(def) {
    return [
      {
        url: tencent120KlineUrlFor(def), source: '腾讯行情',
        parse: function (json) { return parseTencent120Kline(json, def); }
      },
      { url: eastmoneyKlineUrlFor(def, 60), parse: parseEastmoney120, source: '东方财富' }
    ];
  }

  function parseQuote(json, def) {
    var d = json && json.data;
    if (!d) throw new Error('行情数据为空');
    var scale = Math.pow(10, typeof d.f59 === 'number' ? d.f59 : 3);
    var price = Number(d.f43) / scale;
    var preClose = Number(d.f60) / scale;
    if (!isFinite(price) || price <= 0) price = preClose;
    if (!isFinite(price) || price <= 0) throw new Error('价格无效');
    if (!isFinite(preClose) || preClose <= 0) preClose = price;
    var change = d.f169 !== undefined && d.f169 !== null ? Number(d.f169) / scale : price - preClose;
    var pct = d.f170 !== undefined && d.f170 !== null ? Number(d.f170) / 100 : (price - preClose) / preClose * 100;
    return {
      symbol: def.code,
      code: def.code,
      market: def.market,
      name: d.f58 || (def.name || def.code),
      price: price,
      preClose: preClose,
      open: Number(d.f46) / scale,
      high: Number(d.f44) / scale,
      low: Number(d.f45) / scale,
      change: change,
      changePct: pct,
      volumeLots: Number(d.f47) || 0,
      amount: Number(d.f48) || 0,
      time: d.f86 ? new Date(Number(d.f86) * 1000) : new Date(),
      live: true
    };
  }

  function parseKline(json) {
    var d = json && json.data;
    if (!d || !Array.isArray(d.klines) || d.klines.length === 0) throw new Error('K线数据为空');
    var out = [];
    for (var i = 0; i < d.klines.length; i++) {
      var parts = String(d.klines[i]).split(',');
      if (parts.length < 6) continue;
      var bar = {
        date: parts[0],
        open: Number(parts[1]),
        close: Number(parts[2]),
        high: Number(parts[3]),
        low: Number(parts[4]),
        volume: Number(parts[5]),
        amount: Number(parts[6]) || 0
      };
      if (!isFinite(bar.close) || !isFinite(bar.high) || !isFinite(bar.low) || bar.close <= 0) continue;
      out.push(bar);
    }
    if (!out.length) throw new Error('K线数据无效');
    return { name: d.name, bars: out };
  }

  function parseTencentTime(text) {
    var s = String(text || '');
    if (s.length < 14) return 0;
    return new Date(
      Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)),
      Number(s.slice(8, 10)), Number(s.slice(10, 12)), Number(s.slice(12, 14))
    ).getTime();
  }

  function parseTencentQuote(text, def) {
    var raw = String(text || '');
    var start = raw.indexOf('"');
    var end = raw.lastIndexOf('"');
    if (start < 0 || end <= start) throw new Error('备用行情为空');
    var parts = raw.substring(start + 1, end).split('~');
    if (parts.length < 35) throw new Error('备用行情无效');
    return quoteFromTencentParts(parts, def);
  }

  function parseTencentQuotes(text) {
    var raw = String(text || '');
    var map = {};
    var re = /v_([a-z]{2}\d{6})="([^"]*)"/g;
    var m;
    while ((m = re.exec(raw)) !== null) {
      var tcode = m[1];
      var content = m[2];
      if (!content) continue;
      var parts = content.split('~');
      if (parts.length < 35) continue;
      var def = { market: tcode.slice(0, 2), code: tcode.slice(2) };
      if (def.market !== 'sh' && def.market !== 'sz') continue;
      try {
        var q = quoteFromTencentParts(parts, def);
        if (q && q.price) map[tcode] = q;
      } catch (e) {}
    }
    return map;
  }

  function quoteFromTencentParts(parts, def) {
    var price = Number(parts[3]);
    var preClose = Number(parts[4]);
    if (!isFinite(price) || price <= 0) price = preClose;
    if (!isFinite(preClose) || preClose <= 0) preClose = price;
    if (!isFinite(price) || price <= 0) throw new Error('价格无效');
    var change = Number(parts[31]);
    if (!isFinite(change)) change = price - preClose;
    var pct = Number(parts[32]);
    if (!isFinite(pct)) pct = (price - preClose) / preClose * 100;
    var ts = parseTencentTime(parts[30]) || Date.now();
    var rawVol = Number(parts[6]) || 0;
    var amountVal = (Number(parts[37]) || 0) * 10000;
    var volLots = rawVol;
    if (rawVol > 0 && amountVal > 0 && price > 0) {
      var volUnit = amountVal / (rawVol * price);
      if (volUnit > 0.2 && volUnit < 2) volLots = rawVol / 100;
    }
    return {
      symbol: def.code,
      code: def.code,
      market: def.market,
      name: parts[1] || (def.name || def.code),
      price: price,
      preClose: preClose,
      open: Number(parts[5]) || price,
      high: Number(parts[33]) || price,
      low: Number(parts[34]) || price,
      change: change,
      changePct: pct,
      volumeLots: volLots,
      amount: amountVal,
      time: new Date(ts),
      live: true
    };
  }

  function parseTencentDayKline(json, def) {
    var data = json && json.data;
    var codeData = data && data[tencentCodeFor(def)];
    var lines = codeData && (codeData.qfqday || codeData.day);
    if (!Array.isArray(lines) || !lines.length) throw new Error('备用K线为空');
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var a = lines[i];
      if (!Array.isArray(a) || a.length < 6) continue;
      var bar = {
        date: String(a[0]),
        open: Number(a[1]),
        close: Number(a[2]),
        high: Number(a[3]),
        low: Number(a[4]),
        volume: Number(a[5]) || 0,
        amount: 0
      };
      if (!isFinite(bar.close) || !isFinite(bar.high) || !isFinite(bar.low) || bar.close <= 0) continue;
      out.push(bar);
    }
    if (!out.length) throw new Error('备用K线无效');
    return { name: tencentCodeFor(def), bars: out };
  }

  function parseTencent120Kline(json, def) {
    var data = json && json.data;
    var codeData = data && data[tencentCodeFor(def)];
    var lines = codeData && codeData.m120;
    if (!Array.isArray(lines) || !lines.length) throw new Error('120分钟K线为空');
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var a = lines[i];
      if (!Array.isArray(a) || a.length < 6) continue;
      var t = String(a[0]);
      var label = t.length >= 12
        ? t.slice(0, 4) + '-' + t.slice(4, 6) + '-' + t.slice(6, 8) + ' ' + t.slice(8, 10) + ':' + t.slice(10, 12)
        : t;
      var bar = {
        date: label,
        open: Number(a[1]),
        close: Number(a[2]),
        high: Number(a[3]),
        low: Number(a[4]),
        volume: Number(a[5]) || 0,
        amount: 0
      };
      if (!isFinite(bar.close) || !isFinite(bar.high) || !isFinite(bar.low) || bar.close <= 0) continue;
      out.push(bar);
    }
    if (!out.length) throw new Error('120分钟K线无效');
    return { name: '120分钟', bars: out };
  }

  function merge120Pair(a, b, label) {
    return {
      date: label,
      open: a.open,
      close: b.close,
      high: Math.max(a.high, b.high),
      low: Math.min(a.low, b.low),
      volume: a.volume + b.volume,
      amount: 0
    };
  }

  function parseEastmoney120(json) {
    var d = json && json.data;
    if (!d || !Array.isArray(d.klines) || !d.klines.length) throw new Error('60分钟K线为空');
    var raw = [];
    for (var i = 0; i < d.klines.length; i++) {
      var p = String(d.klines[i]).split(',');
      if (p.length < 6) continue;
      var dt = String(p[0]).split(' ');
      if (dt.length < 2) continue;
      var item = {
        day: dt[0], time: dt[1], open: Number(p[1]), close: Number(p[2]),
        high: Number(p[3]), low: Number(p[4]), volume: Number(p[5]) || 0
      };
      if (!isFinite(item.close) || item.close <= 0) continue;
      raw.push(item);
    }
    var out = [];
    var idx = 0;
    while (idx < raw.length) {
      var day = raw[idx].day;
      var bucket = [];
      while (idx < raw.length && raw[idx].day === day) bucket.push(raw[idx++]);
      if (bucket.length >= 2) out.push(merge120Pair(bucket[0], bucket[1], day + ' 11:30'));
      if (bucket.length >= 4) out.push(merge120Pair(bucket[2], bucket[3], day + ' 15:00'));
    }
    if (!out.length) throw new Error('120分钟K线无效');
    return { name: '120分钟', bars: out };
  }

  function computeIndicators() {
    if (!bars || bars.length < 2) {
      indicators = null;
      return;
    }
    var closes = [];
    for (var i = 0; i < bars.length; i++) closes.push(bars[i].close);
    var ma20 = Q.sma(closes, 20);
    var ma60 = Q.sma(closes, 60);
    var ma200 = Q.sma(closes, 200);
    var boll = Q.bollinger(closes, 20, 2);
    var rsi14 = Q.rsi(closes, 14);
    var atr14 = Q.atr(bars, 14);
    var td = Q.tdSequential(closes, 4, 9);
    indicators = {
      closes: closes,
      ma20: ma20,
      ma60: ma60,
      ma200: ma200,
      boll: boll,
      rsi: rsi14,
      atr: atr14,
      td: td,
      latest: {
        close: closes[closes.length - 1],
        ma20: Q.latest(ma20),
        ma60: Q.latest(ma60),
        ma200: Q.latest(ma200),
        bollMid: Q.latest(boll.mid),
        bollUpper: Q.latest(boll.upper),
        bollLower: Q.latest(boll.lower),
        rsi: Q.latest(rsi14),
        atr: Q.latest(atr14),
        tdUp: td.up[td.up.length - 1],
        tdDown: td.down[td.down.length - 1]
      },
      date: bars[bars.length - 1].date
    };
  }

  function computeIndicators120() {
    if (!bars120 || bars120.length < 5) {
      indicators120 = null;
      return;
    }
    var closes = [];
    for (var i = 0; i < bars120.length; i++) closes.push(bars120[i].close);
    var td = Q.tdSequential(closes, 4, 9);
    indicators120 = {
      closes: closes,
      td: td,
      latest: {
        close: closes[closes.length - 1],
        tdUp: td.up[td.up.length - 1],
        tdDown: td.down[td.down.length - 1]
      },
      date: bars120[bars120.length - 1].date
    };
  }

  function tdCounts(info) {
    if (!info) return null;
    return { up: info.up || 0, down: info.down || 0 };
  }

  function tdLabel(info) {
    if (!info) return '--';
    if (info.down >= 9) return '低9';
    if (info.up >= 9) return '高9';
    if (info.down > 0) return '低' + info.down + '（距低9 ' + (9 - info.down) + '根）';
    if (info.up > 0) return '高' + info.up + '（距高9 ' + (9 - info.up) + '根）';
    return '0';
  }

  function tdShort(info) {
    if (!info) return '--';
    if (info.down >= 9) return '低9';
    if (info.up >= 9) return '高9';
    if (info.down > 0) return '低' + info.down;
    if (info.up > 0) return '高' + info.up;
    return '--';
  }

  function tdColor(info) {
    if (!info) return '#8A93A6';
    if (info.down >= 9) return '#EF4444';
    if (info.up >= 9) return '#22C55E';
    if (info.down > 0 || info.up > 0) return '#F59E0B';
    return '#8A93A6';
  }

  function dailyTdCounts() {
    return indicators && indicators.latest ? { up: indicators.latest.tdUp || 0, down: indicators.latest.tdDown || 0 } : null;
  }

  function m120TdCounts() {
    return indicators120 && indicators120.latest ? { up: indicators120.latest.tdUp || 0, down: indicators120.latest.tdDown || 0 } : null;
  }

  function tdPrevCounts(closes, endExclusive) {
    var u = 0;
    var d = 0;
    for (var i = 4; i < endExclusive; i++) {
      if (closes[i] > closes[i - 4]) {
        u = u >= 9 ? 1 : u + 1;
        d = 0;
      } else if (closes[i] < closes[i - 4]) {
        d = d >= 9 ? 1 : d + 1;
        u = 0;
      } else {
        u = 0;
        d = 0;
      }
    }
    return { up: u, down: d };
  }

  function tdEndMinute(label, daily) {
    if (daily) return 900;
    var m = /(\d{2}):(\d{2})/.exec(String(label || ''));
    if (!m) return -1;
    return Number(m[1]) * 60 + Number(m[2]);
  }

  function tdClockText(endMin) {
    var h = Math.floor(endMin / 60);
    var m = endMin % 60;
    return (h < 10 ? '0' + h : h) + ':' + (m < 10 ? '0' + m : m);
  }

  function checkTdAlerts() {
    var fired = loadJson(KEYS.tdAlert, {});
    if (!fired || typeof fired !== 'object') fired = {};
    var changed = false;
    var now = new Date();
    var mins = now.getHours() * 60 + now.getMinutes();
    var today = Q.todayStr();
    var price = quote && quote.price ? quote.price : 0;

    function consider(preKey, confirmKey, label, closes, lastLabel, daily) {
      if (!closes || closes.length < 6 || !lastLabel) return;
      var endMin = tdEndMinute(lastLabel, daily);
      if (endMin < 0) return;
      var datePart = String(lastLabel).slice(0, 10);
      var sameDay = datePart === today;
      var forming = sameDay && mins < endMin;
      var completed = !sameDay || mins >= endMin;
      var n = closes.length;

      if (forming && mins >= endMin - 10 && price > 0) {
        var prev = tdPrevCounts(closes, n - 1);
        var threshold = closes[n - 5];
        if (prev.down === 8 || prev.up === 8) {
          var isLow = prev.down === 8;
          var preSig = isLow ? 'low9' : 'high9';
          var preId = lastLabel + '|pre|' + preSig;
          if (fired[preKey] !== preId) {
            fired[preKey] = preId;
            changed = true;
            var satisfied = isLow ? price < threshold : price > threshold;
            addAlert('warn',
              label + (isLow ? '低9预提醒' : '高9预提醒'),
              '科创50指数（000688）' + label + (isLow ? '低8' : '高8') + '后最后一根（' + tdClockText(endMin) + '收盘确认）：若收盘价' +
              (isLow ? ' < ' : ' > ') + Q.formatPrice(threshold) + ' → 形成' + (isLow ? '低9' : '高9') +
              '；收盘' + (isLow ? ' ≥ ' : ' ≤ ') + Q.formatPrice(threshold) + ' → 不会形成' +
              (isLow ? '低9' : '高9') + '。当前价 ' + Q.formatPrice(price) +
              (satisfied ? '，目前满足。' : '，目前不满足。') + '仅指标提示，不构成买卖依据。');
          }
        }
      } else if (completed) {
        var full = tdPrevCounts(closes, n);
        var sig = full.down >= 9 ? 'low9' : (full.up >= 9 ? 'high9' : '');
        if (!sig) return;
        var confId = lastLabel + '|' + sig;
        if (fired[confirmKey] === confId) return;
        fired[confirmKey] = confId;
        changed = true;
        var low = sig === 'low9';
        var ref = closes[n - 5];
        var last = closes[n - 1];
        addAlert('warn', label + (low ? '低9' : '高9'),
          '科创50指数（000688）' + lastLabel + ' ' + label + '出现' + (low ? '低9' : '高9') + '（收盘 ' + Q.formatPrice(last) +
          (low ? ' < ' : ' > ') + '4根前 ' + Q.formatPrice(ref) + '；连续9根收盘' +
          (low ? '低于' : '高于') + '4根前收盘，' + (low ? '下跌衰竭，偏底部参考' : '上涨衰竭，偏顶部参考') +
          '）。仅指标提示，不构成买卖依据。');
      }
    }

    var dailyCloses = [];
    for (var i = 0; i < bars.length; i++) dailyCloses.push(bars[i].close);
    consider('kc50idxDailyPre', 'kc50idxDaily', '日线', dailyCloses,
      bars.length ? bars[bars.length - 1].date : '', true);
    var closes120 = [];
    for (var j = 0; j < bars120.length; j++) closes120.push(bars120[j].close);
    consider('kc50idxM120Pre', 'kc50idxM120', '120分钟', closes120,
      bars120.length ? bars120[bars120.length - 1].date : '', false);
    if (changed) saveJson(KEYS.tdAlert, fired);
  }

  function saveQuoteCacheFor(key, q) {
    if (!q) return;
    var cache = {};
    for (var k in q) cache[k] = q[k];
    cache.savedAt = Date.now();
    saveJson(key, cache);
  }

  function refreshOneWatch(def, force) {
    var st = watchStates[def.key];
    if (!st) return Promise.resolve();
    var now = Date.now();
    var trading = isTradingTime();
    if (!force && now - st.lastTry < (trading ? 4000 : 45000)) return Promise.resolve();
    st.lastTry = now;
    var chain = fetchFromSources(quoteSourcesFor(def)).then(function (q) {
      q.fetchedAt = Date.now();
      q.live = true;
      st.quote = q;
      renderIndexWatch();
    }).catch(function () {});
    var needKline = force || st.bars.length === 0 || now - st.lastKline > (trading ? 20000 : 300000);
    var need120 = force || st.bars120.length === 0 || now - st.lastKline120 > (trading ? 30000 : 300000);
    if (needKline) {
      chain = chain.then(function () {
        return fetchFromSources(klineSourcesFor(def)).then(function (parsed) {
          st.bars = parsed.bars;
          st.lastKline = Date.now();
          renderIndexWatch();
        }).catch(function () {});
      });
    }
    if (need120) {
      chain = chain.then(function () {
        return fetchFromSources(kline120SourcesFor(def)).then(function (parsed) {
          st.bars120 = parsed.bars;
          st.lastKline120 = Date.now();
          renderIndexWatch();
        }).catch(function () {});
      });
    }
    return chain;
  }

  function refreshWatchIndexes(force) {
    var tasks = [];
    for (var i = 1; i < WATCH_INDEXES.length; i++) tasks.push(refreshOneWatch(WATCH_INDEXES[i], force));
    return Promise.all(tasks);
  }

  function refreshAll(force) {
    if (busy) return Promise.resolve();
    busy = true;
    setDataStatus('刷新中...', false);
    var now = Date.now();
    var tradingNow = isTradingTime();
    var needKline = force || bars.length === 0 || (now - lastKlineFetch > (tradingNow ? 20000 : 300000));
    var need120 = force || bars120.length === 0 || (now - lastKline120Fetch > (tradingNow ? 30000 : 300000));

    var pIndexQuote = fetchFromSources(quoteSourcesFor(SIGNAL_INDEX)).then(function (q) {
      q.fetchedAt = Date.now();
      q.live = true;
      quote = q;
      saveQuoteCacheFor(KEYS.indexQuote, quote);
      renderQuote();
    });
    var pEtfQuote = fetchFromSources(quoteSourcesFor(etfDef())).then(function (q) {
      q.fetchedAt = Date.now();
      q.live = true;
      etfQuote = q;
      saveQuoteCacheFor(KEYS.etfQuote, etfQuote);
    }).catch(function () {});

    var pKline = needKline ? fetchFromSources(klineSourcesFor(SIGNAL_INDEX)).then(function (parsed) {
      bars = parsed.bars;
      lastKlineFetch = Date.now();
      klineCache = { code: SIGNAL_INDEX.code, savedAt: Date.now(), bars: bars };
      saveJson(KEYS.kline, klineCache);
      computeIndicators();
    }).catch(function () {
      if (klineCache && klineCache.code === SIGNAL_INDEX.code && Array.isArray(klineCache.bars)) {
        bars = klineCache.bars;
        computeIndicators();
      } else {
        bars = [];
        indicators = null;
      }
    }) : Promise.resolve();

    var p120 = need120 ? pKline.then(function () {
      return fetchFromSources(kline120SourcesFor(SIGNAL_INDEX)).then(function (parsed120) {
        bars120 = parsed120.bars;
        lastKline120Fetch = Date.now();
        kline120Cache = { code: SIGNAL_INDEX.code, savedAt: Date.now(), bars: bars120 };
        saveJson(KEYS.kline120, kline120Cache);
        computeIndicators120();
      }).catch(function () {
        if (kline120Cache && kline120Cache.code === SIGNAL_INDEX.code && Array.isArray(kline120Cache.bars)) {
          bars120 = kline120Cache.bars;
          computeIndicators120();
        } else {
          bars120 = [];
          indicators120 = null;
        }
      });
    }) : Promise.resolve();

    var pWatch = refreshWatchIndexes(force);
    var pStocks = refreshStocks(force);

    return pIndexQuote.then(function () {
      return Promise.all([pEtfQuote, pKline, p120, pWatch, pStocks]);
    }).then(function () {
      checkTdAlerts();
      onTrendTick();
      renderAll();
      syncNativeMonitor();
      var source = quote && quote.source ? quote.source : '腾讯行情';
      if (quote && quote.price) {
        setDataStatus('更新于 ' + Q.timeStr(quote.time) + ' · ' + source + ' · 可能延迟', false);
      }
    }).catch(function (err) {
      var message = err && err.message ? err.message : '网络错误';
      setDataStatus('数据获取失败：' + message + '。请检查Wi-Fi或代理设置', true);
      renderAll();
    }).then(function () {
      busy = false;
    });
  }

  function schedule() {
    if (timer) window.clearTimeout(timer);
    var delay = (isTradingTime() || debugForceSignals) ? REALTIME_POLL_MS : 60000;
    timer = window.setTimeout(function () {
      refreshAll(false).then(schedule);
    }, delay);
  }

  function renderQuote() {
    if (!quote) {
      el.quoteName.textContent = '科创50指数 · 000688';
      el.price.textContent = '--';
      el.price.style.color = '#E8EDF7';
      el.change.textContent = '--';
      el.change.className = 'change flat';
      el.metaOpen.textContent = '开 --';
      el.metaHigh.textContent = '高 --';
      el.metaLow.textContent = '低 --';
      el.metaVol.textContent = '量 --';
      return;
    }
    el.quoteName.textContent = (quote.name || '科创50') + ' · ' + SIGNAL_INDEX.code;
    el.price.textContent = Q.formatPrice(quote.price);
    var cls = quote.changePct > 0 ? 'up' : (quote.changePct < 0 ? 'down' : 'flat');
    el.price.style.color = quote.changePct > 0 ? '#EF4444' : (quote.changePct < 0 ? '#22C55E' : '#E8EDF7');
    el.change.textContent = Q.formatPrice(quote.change) + '  ' + Q.formatPct(quote.changePct);
    el.change.className = 'change ' + cls;
    el.metaOpen.textContent = '开 ' + (quote.open ? Q.formatPrice(quote.open) : '--');
    el.metaHigh.textContent = '高 ' + (quote.high ? Q.formatPrice(quote.high) : '--');
    el.metaLow.textContent = '低 ' + (quote.low ? Q.formatPrice(quote.low) : '--');
    el.metaVol.textContent = '量 ' + (quote.volumeLots ? Q.formatMoney(quote.volumeLots / 10000) + '万手' : '--');
    var statusText = (isTradingTime() ? '交易中' : '休市') + ' · ' + Q.timeStr(quote.time) +
      (quote.live ? '' : ' · 缓存');
    if (etfPrice()) statusText += ' · 588000ETF ' + Q.formatPrice(etfPrice());
    el.marketStatus.textContent = statusText;
  }

  function renderOverviewTrend() {
    if (!quote || !quote.price) {
      el.signalCard.className = 'card signal-card wait';
      el.signalTitle.className = 'signal-title wait';
      el.signalTitle.textContent = '加载中';
      el.signalDesc.textContent = '正在获取科创50指数 000688 行情与趋势...';
      el.signalSide.textContent = 'MA20 + 斜率';
      el.signalReason.textContent = '';
      el.copyOrderBtn.disabled = true;
      return;
    }
    var info = trendSignalInfo();
    if (!info) {
      el.signalCard.className = 'card signal-card wait';
      el.signalTitle.className = 'signal-title wait';
      el.signalTitle.textContent = '指标加载中';
      el.signalDesc.textContent = '日线数据不足，等待K线加载...';
      el.signalSide.textContent = 'MA20 + 斜率';
      el.signalReason.textContent = '';
      el.copyOrderBtn.disabled = true;
      return;
    }
    var inMarket = trendPaper.shares > 0;
    var pending = trendPending && !trendPending.executed ? trendPending : null;
    var confirmTime = !settings.trendConfirm || isTrendConfirmTime();
    var cls = 'wait';
    var title = '空仓';
    var side = '趋势空仓';
    var desc = '';
    if (pending) {
      cls = pending.side;
      title = pending.side === 'buy' ? '趋势买入信号' : '趋势卖出信号';
      side = settings.trendAutoSim ? '模拟成交失败待重试' : '待手动确认';
      desc = '现价 ' + Q.formatPrice(info.price) + (pending.side === 'buy' ? ' > ' : ' < ') +
        'MA20 ' + Q.formatPrice(info.ma) + '；建议' +
        (pending.side === 'buy' ? '买入 ' : '卖出 ') + pending.shares + ' 股。';
      el.copyOrderBtn.disabled = false;
    } else if (inMarket) {
      cls = 'buy';
      title = '持有';
      side = '趋势多单';
      desc = info.sell
        ? '现价跌破 MA20，等待收盘确认卖出。'
        : '现价 ' + Q.formatPrice(info.price) + ' 在 MA20 ' + Q.formatPrice(info.ma) + ' 上方，趋势持有。';
      el.copyOrderBtn.disabled = true;
    } else if (info.buy && !confirmTime) {
      cls = 'wait';
      title = '盘中参考';
      side = '14:50 后确认';
      desc = '现价站上 MA20 且 MA20 向上，14:50 后确认买入。';
      el.copyOrderBtn.disabled = true;
    } else if (info.buy) {
      cls = 'buy';
      title = '可买';
      side = settings.trendAutoSim ? '自动模拟' : '等待手动确认';
      desc = '现价 ' + Q.formatPrice(info.price) + ' 站上 MA20 ' + Q.formatPrice(info.ma) +
        '，MA20 ' + (info.slopeUp ? '向上' : '走平/向下') + '，满足买入条件。';
      el.copyOrderBtn.disabled = true;
    } else {
      cls = 'wait';
      title = '空仓';
      side = '趋势空仓';
      desc = '现价 ' + Q.formatPrice(info.price) + ' 在 MA20 ' + Q.formatPrice(info.ma) +
        ' 下方，等待收盘站上 MA20 且 MA20 向上。';
      el.copyOrderBtn.disabled = true;
    }
    el.signalCard.className = 'card signal-card ' + cls;
    el.signalTitle.className = 'signal-title ' + cls;
    el.signalTitle.textContent = title;
    el.signalSide.textContent = side;
    el.signalDesc.textContent = desc;
    el.signalReason.textContent = '指数000688 · MA20 ' + Q.formatPrice(info.ma) + ' · ' +
      (info.slopeUp ? '斜率向上' : '斜率走平/向下') + ' · 偏离 ' +
      Q.formatPct(info.deviation) + ' · 全仓 · T+1 · 日线' + tdShort(dailyTdCounts()) +
      ' · 120分' + tdShort(m120TdCounts());
  }

  function renderOverviewPaper() {
    var price = etfPrice();
    var total = trendPaper.cash + trendPaper.shares * price;
    var returnPct = trendPaper.initialCapital
      ? (total - trendPaper.initialCapital) / trendPaper.initialCapital * 100 : 0;
    el.miniTotal.textContent = '¥' + Q.formatMoney(total);
    el.miniReturn.textContent = Q.formatPct(returnPct);
    el.miniReturn.style.color = returnPct > 0 ? '#EF4444' : (returnPct < 0 ? '#22C55E' : '#8A93A6');
  }

  function renderIndicators() {
    if (!indicators || !indicators.latest || !quote) {
      el.metricMa200.textContent = '--';
      el.metricMa60.textContent = '--';
      el.metricAtr.textContent = '--';
      el.metricRsi.textContent = '--';
      el.metricBoll.textContent = '--';
      el.metricMa20Overview.textContent = '--';
      el.metricTdDaily.textContent = '--';
      el.metricTd120.textContent = '--';
      el.indicatorTime.textContent = '日线';
      return;
    }
    var l = indicators.latest;
    var price = quote.price;
    var ma200Color = l.ma200 ? (price >= l.ma200 ? '#22C55E' : '#F59E0B') : '#8A93A6';
    el.metricMa200.textContent = Q.formatPrice(l.ma200);
    el.metricMa200.style.color = ma200Color;
    el.metricMa60.textContent = Q.formatPrice(l.ma60);
    el.metricAtr.textContent = Q.formatPrice(l.atr) +
      (l.atr ? '（' + (l.atr / price * 100).toFixed(1) + '%）' : '');
    if (l.rsi === null) {
      el.metricRsi.textContent = '--';
    } else {
      var rsiLabel = l.rsi >= 70 ? '超买' : (l.rsi <= 30 ? '超卖' : '中性');
      el.metricRsi.textContent = l.rsi.toFixed(1) + ' ' + rsiLabel;
      el.metricRsi.style.color = l.rsi >= 70 ? '#EF4444' : (l.rsi <= 30 ? '#22C55E' : '#E8EDF7');
    }
    if (l.bollUpper && l.bollLower) {
      var pos = (price - l.bollLower) / (l.bollUpper - l.bollLower) * 100;
      pos = Math.max(0, Math.min(100, pos));
      el.metricBoll.textContent = (pos <= 20 ? '下轨 ' : (pos >= 80 ? '上轨 ' : '中轨 ')) + pos.toFixed(0) + '%';
      el.metricBoll.style.color = pos <= 20 ? '#22C55E' : (pos >= 80 ? '#EF4444' : '#E8EDF7');
    } else {
      el.metricBoll.textContent = '--';
    }
    el.metricMa20Overview.textContent = Q.formatPrice(l.ma20);
    el.metricMa20Overview.style.color = l.ma20
      ? (price >= l.ma20 ? '#22C55E' : '#EF4444') : '#8A93A6';
    var overviewTdDaily = dailyTdCounts();
    var overviewTd120 = m120TdCounts();
    el.metricTdDaily.textContent = tdShort(overviewTdDaily);
    el.metricTdDaily.style.color = tdColor(overviewTdDaily);
    el.metricTd120.textContent = tdShort(overviewTd120);
    el.metricTd120.style.color = tdColor(overviewTd120);
    el.indicatorTime.textContent = indicators.date + ' 日线 · 000688';
  }

  function tdCountsForBars(list) {
    if (!list || list.length < 5) return null;
    var closes = [];
    for (var i = 0; i < list.length; i++) closes.push(list[i].close);
    var td = Q.tdSequential(closes, 4, 9);
    return {
      up: td.up[td.up.length - 1] || 0,
      down: td.down[td.down.length - 1] || 0
    };
  }

  function tdDetailText(info) {
    if (!info) return '--';
    if (info.down >= 9) return '连续9根低于4根前收盘';
    if (info.up >= 9) return '连续9根高于4根前收盘';
    if (info.down > 0) return '连' + info.down + '根 · 距低9 ' + (9 - info.down) + '根';
    if (info.up > 0) return '连' + info.up + '根 · 距高9 ' + (9 - info.up) + '根';
    return '无序列';
  }

  function indexSnapshot(def) {
    var st = def.key === SIGNAL_INDEX.key
      ? { quote: quote, bars: bars, bars120: bars120 }
      : watchStates[def.key];
    if (!st) return null;
    var price = st.quote && st.quote.price ? st.quote.price : 0;
    var trend = price > 0 ? maSlopeInfo(price, st.bars, settings.trendMA, settings.trendSlope) : null;
    return {
      def: def,
      quote: st.quote,
      price: price,
      trend: trend,
      tdDaily: tdCountsForBars(st.bars),
      td120: tdCountsForBars(st.bars120)
    };
  }

  function indexTrendShort(trend) {
    if (!trend) return { text: '--', color: '#8A93A6' };
    if (trend.price > trend.ma) {
      return trend.slopeUp
        ? { text: '多头', color: '#22C55E' }
        : { text: '站上·斜率弱', color: '#F59E0B' };
    }
    return { text: '跌破MA20', color: '#EF4444' };
  }

  function tdCountShort(td) {
    if (!td) return '';
    if (td.up > 0) return '连' + td.up + '根';
    if (td.down > 0) return '连' + td.down + '根';
    return '';
  }

  function renderIndexWatch() {
    if (!el.indexMarketList) return;
    var html = '<div class="idx-mini-grid">';
    for (var i = 0; i < WATCH_INDEXES.length; i++) {
      var def = WATCH_INDEXES[i];
      var snap = indexSnapshot(def);
      var primary = def.key === SIGNAL_INDEX.key;
      var hasPrice = !!(snap && snap.price);
      var priceText = hasPrice ? Q.formatPrice(snap.price) : '--';
      var pct = snap && snap.quote && typeof snap.quote.changePct === 'number' ? snap.quote.changePct : 0;
      var pctCls = pct > 0 ? 'up' : (pct < 0 ? 'down' : 'flat');
      var priceColor = !hasPrice ? '#E8EDF7' : (pct > 0 ? '#EF4444' : (pct < 0 ? '#22C55E' : '#E8EDF7'));
      var trend = snap ? snap.trend : null;
      var trendView = indexTrendShort(trend);
      var tdDaily = snap ? snap.tdDaily : null;
      var td120 = snap ? snap.td120 : null;
      html += '<div class="idx-mini' + (primary ? ' primary' : '') + '">' +
        '<div class="im-top"><span class="im-name">' + def.name +
          (primary ? '<em>信号</em>' : '') + '</span><span class="im-code">' + def.code + '</span></div>' +
        '<div class="im-price" style="color:' + priceColor + '">' + priceText +
          '<span class="' + pctCls + '">' + (hasPrice ? Q.formatPct(pct) : '') + '</span></div>' +
        '<div class="im-line">MA20 <b style="color:' + trendView.color + '">' + trendView.text + '</b></div>' +
        '<div class="im-line">日线 <b style="color:' + tdColor(tdDaily) + '">' + tdShort(tdDaily) + '</b>' +
          '<i>' + tdCountShort(tdDaily) + '</i></div>' +
        '<div class="im-line">120分 <b style="color:' + tdColor(td120) + '">' + tdShort(td120) + '</b>' +
          '<i>' + tdCountShort(td120) + '</i></div>' +
      '</div>';
    }
    html += '</div>';
    el.indexMarketList.innerHTML = html;
  }

  function escHtml(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtStockPrice(v) {
    if (v === null || v === undefined || isNaN(v)) return '--';
    return Number(v).toFixed(2);
  }

  function decodeUnicodeEscapes(s) {
    return String(s || '').replace(/\\u([0-9a-fA-F]{4})/g, function (m, h) {
      return String.fromCharCode(parseInt(h, 16));
    });
  }

  function saveStockWatchlist() {
    saveJson(KEYS.watchlist, watchlist);
    saveJson(KEYS.stockSelected, selectedStockKey || '');
  }

  function saveStockQuotesCache() {
    var quotes = {};
    for (var key in stockStates) {
      if (!stockStates.hasOwnProperty(key)) continue;
      var st = stockStates[key];
      if (!st.quote || !st.quote.price) continue;
      var c = {};
      for (var k in st.quote) c[k] = st.quote[k];
      c.savedAt = Date.now();
      quotes[key] = c;
    }
    saveJson(KEYS.stockQuotes, { savedAt: Date.now(), quotes: quotes });
  }

  function saveSelectedStockDetailCache() {
    if (!selectedStockKey) {
      window.localStorage.removeItem(KEYS.stockDetail);
      return;
    }
    var st = stockStates[selectedStockKey];
    if (!st) return;
    saveJson(KEYS.stockDetail, {
      key: selectedStockKey,
      savedAt: Date.now(),
      bars: st.bars || [],
      bars120: st.bars120 || []
    });
  }

  function computeStockTd120(st) {
    st.td120 = st.bars120 && st.bars120.length >= 5 ? tdCountsForBars(st.bars120) : null;
  }

  function computeStockIndicatorsFor(st) {
    if (!st || !st.bars || st.bars.length < 2) {
      if (st) st.indicators = null;
      return;
    }
    var closes = [];
    for (var i = 0; i < st.bars.length; i++) closes.push(st.bars[i].close);
    var period = settings.trendMA || 20;
    var maTrend = Q.sma(closes, period);
    var ma60 = Q.sma(closes, 60);
    var ma200 = Q.sma(closes, 200);
    var boll = Q.bollinger(closes, 20, 2);
    var rsi14 = Q.rsi(closes, 14);
    var atr14 = Q.atr(st.bars, 14);
    var td = Q.tdSequential(closes, 4, 9);
    st.indicators = {
      period: period,
      closes: closes,
      maTrend: maTrend,
      ma60: ma60,
      ma200: ma200,
      boll: boll,
      rsi: rsi14,
      atr: atr14,
      td: td,
      latest: {
        close: closes[closes.length - 1],
        maTrend: Q.latest(maTrend),
        ma60: Q.latest(ma60),
        ma200: Q.latest(ma200),
        bollUpper: Q.latest(boll.upper),
        bollLower: Q.latest(boll.lower),
        rsi: Q.latest(rsi14),
        atr: Q.latest(atr14),
        tdUp: td.up[td.up.length - 1] || 0,
        tdDown: td.down[td.down.length - 1] || 0
      },
      date: st.bars[st.bars.length - 1].date
    };
  }

  function recomputeAllStockIndicators() {
    for (var key in stockStates) {
      if (!stockStates.hasOwnProperty(key)) continue;
      var st = stockStates[key];
      if (st.bars.length) computeStockIndicatorsFor(st);
    }
  }

  function stockFallbackQuoteSources(def) {
    var list = [{
      url: eastmoneyQuoteUrlFor(def), source: '东方财富',
      parse: function (json) { return parseQuote(json, def); }
    }];
    if (settings.proxyUrl) {
      list.push({
        url: proxyUrl('quote', def), proxy: true, source: '本地代理',
        parse: function (json) { return parseQuote(json, def); }
      });
    }
    return list;
  }

  function fetchStockQuotes(items) {
    var now = Date.now();
    for (var i = 0; i < items.length; i++) {
      var st0 = stockStateFor(items[i]);
      if (st0) st0.lastQuoteTry = now;
    }
    if (!items.length) return Promise.resolve();
    var codes = [];
    for (var j = 0; j < items.length; j++) codes.push(tencentCodeFor(items[j]));
    return fetchText('https://qt.gtimg.cn/q=' + codes.join(','), 8000, 'gbk').then(function (text) {
      var map = parseTencentQuotes(text);
      var got = 0;
      for (var n = 0; n < items.length; n++) {
        var it = items[n];
        var q = map[tencentCodeFor(it)];
        if (!q || !q.price) continue;
        q.fetchedAt = Date.now();
        q.live = true;
        var st = stockStateFor(it);
        if (!st) continue;
        if (it.name && (!q.name || q.name === it.code)) q.name = it.name;
        st.quote = q;
        st.quoteSource = '腾讯行情';
        got++;
      }
      if (!got) throw new Error('批量行情为空');
      saveStockQuotesCache();
    }).catch(function () {
      var chain = Promise.resolve();
      for (var n = 0; n < items.length; n++) {
        (function (it) {
          chain = chain.then(function () {
            var st = stockStateFor(it);
            if (!st) return;
            if (st.quote && st.quote.live && Date.now() - (st.quote.fetchedAt || 0) < 15000) return;
            return fetchFromSources(stockFallbackQuoteSources(st.def)).then(function (q) {
              q.fetchedAt = Date.now();
              q.live = true;
              if (it.name && (!q.name || q.name === it.code)) q.name = it.name;
              st.quote = q;
              st.quoteSource = q.source || '东方财富';
            }).catch(function () {});
          });
        })(items[n]);
      }
      return chain.then(function () { saveStockQuotesCache(); });
    });
  }

  function fetchStockKline(st) {
    st.lastKline = Date.now();
    st.klineError = '';
    return fetchFromSources(klineSourcesFor(st.def)).then(function (parsed) {
      st.bars = parsed.bars;
      st.klineSource = parsed.source || '';
      computeStockIndicatorsFor(st);
      if (selectedStockKey === st.def.key) saveSelectedStockDetailCache();
    }).catch(function () {
      if (!st.bars.length) st.klineError = '日线K线获取失败，稍后重试';
    });
  }

  function fetchStock120(st) {
    st.lastKline120 = Date.now();
    st.kline120Error = '';
    return fetchFromSources(kline120SourcesFor(st.def)).then(function (parsed) {
      st.bars120 = parsed.bars;
      computeStockTd120(st);
      if (selectedStockKey === st.def.key) saveSelectedStockDetailCache();
    }).catch(function () {
      if (!st.bars120.length) st.kline120Error = '120分K线获取失败';
    });
  }

  function parseMinute(json, def) {
    var d = json && json.data && json.data[tencentCodeFor(def)];
    var lines = d && d.data && d.data.data;
    if (!Array.isArray(lines) || !lines.length) throw new Error('分时数据为空');
    var points = [];
    for (var i = 0; i < lines.length; i++) {
      var parts = String(lines[i] || '').split(' ');
      if (parts.length < 3) continue;
      var price = Number(parts[1]);
      if (!isFinite(price) || price <= 0) continue;
      points.push({
        t: String(parts[0]),
        price: price,
        vol: Number(parts[2]) || 0,
        amt: Number(parts[3]) || 0
      });
    }
    if (!points.length) throw new Error('分时数据无效');
    var preClose = 0;
    try {
      var qt = d.qt && d.qt[tencentCodeFor(def)];
      if (Array.isArray(qt)) preClose = Number(qt[4]) || 0;
    } catch (e) {}
    if (!(preClose > 0)) preClose = points[0].price;
    var unit = 0;
    for (var u = 0; u < points.length && !unit; u++) {
      var pu = points[u];
      if (pu.vol > 0 && pu.amt > 0 && pu.price > 0) {
        var rawUnit = pu.amt / (pu.vol * pu.price);
        unit = rawUnit > 10 ? 100 : 1;
      }
    }
    if (!unit) unit = 1;
    for (var j = 0; j < points.length; j++) {
      var pt = points[j];
      pt.avg = pt.vol > 0 && pt.amt > 0 ? pt.amt / (pt.vol * unit) : pt.price;
    }
    return {
      date: String((d.data && d.data.date) || ''),
      preClose: preClose,
      points: points,
      fetchedAt: Date.now()
    };
  }

  function fetchStockMinute(st) {
    st.lastMinuteTry = Date.now();
    st.minuteError = '';
    var url = 'https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + tencentCodeFor(st.def);
    return fetchJson(url, 8000).then(function (json) {
      st.minute = parseMinute(json, st.def);
    }).catch(function () {
      if (!st.minute) st.minuteError = '分时数据获取失败，稍后重试';
    });
  }

  function refreshStocks(force) {
    var items = watchlist.slice();
    var selDef = selectedStockDef();
    if (!items.length && !selDef) return Promise.resolve();
    var now = Date.now();
    var tradingSt = isTradingTime();
    var chain = Promise.resolve();
    var anyQuote = force === true;
    var quoteMs = tradingSt ? 4000 : 45000;
    for (var i = 0; i < items.length && !anyQuote; i++) {
      var stq = stockStateFor(items[i]);
      if (!stq.quote || now - stq.lastQuoteTry > quoteMs) anyQuote = true;
    }
    if (anyQuote && items.length) {
      chain = chain.then(function () { return fetchStockQuotes(items); });
    }
    var klineMs = tradingSt ? 20000 : 300000;
    var kline120Ms = tradingSt ? 30000 : 300000;
    for (var j = 0; j < items.length; j++) {
      (function (it) {
        var st = stockStateFor(it);
        if (force || !st.bars.length || now - st.lastKline > klineMs) {
          chain = chain.then(function () { return fetchStockKline(st); });
        }
      })(items[j]);
    }
    if (selDef) {
      var sst = stockStateFor(selDef);
      if (force || !sst.bars120.length || now - sst.lastKline120 > kline120Ms) {
        chain = chain.then(function () { return fetchStock120(sst); });
      }
      if (stockDetailOpen) {
        var minuteMs = tradingSt ? 4000 : 300000;
        if (force || !sst.minute || now - sst.lastMinuteTry > minuteMs) {
          chain = chain.then(function () { return fetchStockMinute(sst); });
        }
      }
    }
    return chain.catch(function () {});
  }

  function fetchEastmoneySuggest(kw) {
    var url = 'https://searchapi.eastmoney.com/api/suggest/get?input=' + encodeURIComponent(kw) +
      '&type=14&token=D43BF722C8E33BDC906FB84D85E326E8&count=20';
    return fetchJson(url, 6000).then(function (json) {
      var table = json && json.QuotationCodeTable && json.QuotationCodeTable.Data;
      var list = [];
      if (!Array.isArray(table)) return list;
      for (var i = 0; i < table.length && list.length < 20; i++) {
        var it = table[i] || {};
        var classify = String(it.Classify || '');
        if (classify !== 'AStock' && classify !== '23') continue;
        var typeName = String(it.SecurityTypeName || '');
        var market = (typeName.indexOf('沪') === 0 || typeName.indexOf('科创') === 0) ? 'sh'
          : (typeName.indexOf('深') === 0 ? 'sz' : '');
        var code = String(it.Code || '').trim();
        var name = String(it.Name || '').trim();
        if (!market) {
          var qid = String(it.QuoteID || '');
          if (qid.indexOf('1.') === 0) market = 'sh';
          else if (qid.indexOf('0.') === 0 && classify === 'AStock') market = 'sz';
        }
        if (!market || !/^\d{6}$/.test(code)) continue;
        var dup = false;
        for (var j = 0; j < list.length; j++) {
          if (list[j].code === code && list[j].market === market) { dup = true; break; }
        }
        if (dup) continue;
        list.push({ market: market, code: code, name: name || code });
      }
      return list;
    });
  }

  function fetchTencentSuggest(kw) {
    var url = 'https://smartbox.gtimg.cn/s3/?v=2&q=' + encodeURIComponent(kw) + '&t=all';
    return fetchText(url, 6000, 'gbk').then(function (text) {
      var m = /v_hint="([^"]*)"/.exec(String(text || ''));
      var body = m ? m[1] : '';
      var list = [];
      if (!body || body === 'N') return list;
      var rows = body.split('^');
      for (var i = 0; i < rows.length && list.length < 20; i++) {
        var p = rows[i].split('~');
        if (p.length < 5) continue;
        var market = p[0];
        var code = p[1];
        if (String(p[4] || '').indexOf('GP-A') !== 0) continue;
        if (market !== 'sh' && market !== 'sz') continue;
        if (!/^\d{6}$/.test(code)) continue;
        var name = decodeUnicodeEscapes(p[2]) || code;
        var dup = false;
        for (var j = 0; j < list.length; j++) {
          if (list[j].code === code && list[j].market === market) { dup = true; break; }
        }
        if (dup) continue;
        list.push({ market: market, code: code, name: name });
      }
      return list;
    });
  }

  function searchStocks() {
    var kw = String(el.stockSearchInput.value || '').trim();
    if (!kw) { showToast('请输入股票名称、代码或拼音'); return; }
    stockSearchResults = [];
    stockSearchMessage = '搜索中...';
    renderSearchResults();
    function fallback() {
      return fetchTencentSuggest(kw).then(function (list2) { return list2 || []; }, function () { return []; });
    }
    fetchEastmoneySuggest(kw).then(function (list) {
      if (list && list.length) return list;
      return fallback();
    }).catch(function () {
      return fallback();
    }).then(function (list) {
      stockSearchResults = list || [];
      stockSearchMessage = stockSearchResults.length
        ? '' : '未找到沪深A股「' + kw + '」，换个名称/代码/拼音试试';
      renderSearchResults();
    });
  }

  function renderSearchResults() {
    if (!el.stockSearchResults) return;
    if (!stockSearchResults.length) {
      el.stockSearchResults.innerHTML = stockSearchMessage
        ? '<div class="empty-list">' + escHtml(stockSearchMessage) + '</div>' : '';
      return;
    }
    var html = '';
    for (var i = 0; i < stockSearchResults.length; i++) {
      var it = stockSearchResults[i];
      var key = stockKeyOf(it.market, it.code);
      var added = watchIndexOf(key) >= 0;
      html += '<div class="sr-row" data-add-key="' + key + '" data-add-idx="' + i + '">' +
        '<div class="sr-main"><div class="sr-name">' + escHtml(it.name) +
        '<span>' + boardLabel(it) + ' ' + it.code + '</span></div></div>' +
        '<button class="sr-add' + (added ? ' added' : '') + '" type="button">' +
        (added ? '已自选' : '＋自选') + '</button>' +
        '</div>';
    }
    el.stockSearchResults.innerHTML = html;
  }

  function watchIndexOf(key) {
    for (var i = 0; i < watchlist.length; i++) {
      if (stockKeyOf(watchlist[i].market, watchlist[i].code) === key) return i;
    }
    return -1;
  }

  function selectedStockDef() {
    if (!selectedStockKey) return null;
    var idx = watchIndexOf(selectedStockKey);
    return idx >= 0 ? watchlist[idx] : null;
  }

  function addStockToWatch(item) {
    var key = stockKeyOf(item.market, item.code);
    var idx = watchIndexOf(key);
    if (idx >= 0) return watchlist[idx];
    if (watchlist.length >= 30) {
      showToast('自选最多30只');
      return null;
    }
    var entry = { market: item.market, code: item.code, name: item.name || item.code };
    watchlist.unshift(entry);
    stockStateFor(entry);
    saveStockWatchlist();
    return entry;
  }

  function renderDetailViews() {
    if (!stockDetailOpen) return;
    renderStockDetail();
    if (stockChartMode === 'minute') renderMinuteChart();
    else renderStockChart();
  }

  function openStockDetail(key) {
    if (watchIndexOf(key) < 0) return;
    watchLongPressKey = '';
    clearWatchPressTimer();
    var wasOpen = stockDetailOpen;
    stockChartCount = 0;
    stockChartBack = 0;
    stockChartTouch = null;
    stockChartCross = null;
    stockChartDeferredRender = false;
    chartLastTap = 0;
    selectedStockKey = key;
    stockDetailOpen = true;
    saveStockWatchlist();
    var def = selectedStockDef();
    if (def) stockStateFor(def);
    saveSelectedStockDetailCache();
    if (el.stockDetailPage) el.stockDetailPage.classList.add('open');
    if (el.stockDetailScroll) el.stockDetailScroll.scrollTop = 0;
    renderWatchList();
    renderDetailViews();
    if (!wasOpen) {
      try {
        history.pushState({ kcStockDetail: key }, '');
        detailHistoryPushed = true;
      } catch (e) {
        detailHistoryPushed = false;
      }
    }
    var openKey = key;
    refreshStocks(false).then(function () {
      if (stockDetailOpen && selectedStockKey === openKey) renderDetailViews();
    });
  }

  function closeStockDetail() {
    if (!stockDetailOpen) return;
    stockChartTouch = null;
    stockChartCross = null;
    stockChartDeferredRender = false;
    stockDetailOpen = false;
    if (el.stockDetailPage) el.stockDetailPage.classList.remove('open');
    renderWatchList();
    renderAll();
  }

  function requestCloseStockDetail() {
    if (!stockDetailOpen) return;
    closeStockDetail();
    if (detailHistoryPushed) {
      detailHistoryPushed = false;
      try { history.back(); } catch (e) {}
    }
  }

  function setStockChartMode(mode) {
    stockChartMode = mode === 'minute' ? 'minute' : 'kline';
    renderDetailViews();
    if (stockChartMode === 'minute') {
      var def = selectedStockDef();
      var st = def ? stockStateFor(def) : null;
      if (st) {
        var now = Date.now();
        var minuteMs = isTradingTime() ? 4000 : 300000;
        if (!st.minute || now - st.lastMinuteTry > minuteMs) {
          fetchStockMinute(st).then(function () {
            if (stockDetailOpen && stockChartMode === 'minute') renderDetailViews();
          });
        }
      }
    }
  }

  function selectStock(key) {
    openStockDetail(key);
  }

  function addAndSelectStock(item) {
    var entry = addStockToWatch(item);
    if (!entry) return;
    openStockDetail(stockKeyOf(entry.market, entry.code));
    renderSearchResults();
    showToast('已加入自选：' + entry.name);
  }

  function removeStock(key) {
    var idx = watchIndexOf(key);
    if (idx < 0) return;
    watchLongPressKey = '';
    clearWatchPressTimer();
    var name = watchlist[idx].name;
    watchlist.splice(idx, 1);
    delete stockStates[key];
    delete stockQuoteCache[key];
    if (selectedStockKey === key) {
      if (stockDetailOpen) closeStockDetail();
      selectedStockKey = watchlist.length ? stockKeyOf(watchlist[0].market, watchlist[0].code) : '';
      var nextDef = selectedStockDef();
      var nextSt = nextDef ? stockStateFor(nextDef) : null;
      if (nextSt && nextSt.bars.length) {
        computeStockIndicatorsFor(nextSt);
        if (nextSt.bars120.length) computeStockTd120(nextSt);
      }
      saveSelectedStockDetailCache();
    }
    saveStockWatchlist();
    saveStockQuotesCache();
    renderWatchList();
    renderSearchResults();
    showToast('已移除：' + name);
    refreshStocks(false).then(function () {
      renderWatchList();
      if (stockDetailOpen) renderDetailViews();
    });
  }

  function boardLabel(item) {
    var code = String(item && item.code || '');
    if (/^68[89]/.test(code)) return '科创';
    if (/^30[0-3]/.test(code)) return '创业';
    return item && item.market === 'sh' ? '沪' : '深';
  }

  function clearWatchPressTimer() {
    if (watchPressTimer) {
      window.clearTimeout(watchPressTimer);
      watchPressTimer = null;
    }
    watchPressStart = null;
  }

  function beginWatchPress(key, x, y) {
    clearWatchPressTimer();
    suppressWatchClick = false;
    if (!key) return;
    watchPressStart = { key: key, x: x, y: y };
    watchPressTimer = window.setTimeout(function () {
      watchPressTimer = null;
      if (!watchPressStart || watchPressStart.key !== key) return;
      watchLongPressKey = key;
      suppressWatchClick = true;
      renderWatchList();
      showToast('已显示「删除」，点击即可移除');
    }, 550);
  }

  function moveWatchPress(x, y) {
    if (!watchPressStart) return;
    if (Math.abs(x - watchPressStart.x) > 12 || Math.abs(y - watchPressStart.y) > 12) clearWatchPressTimer();
  }

  function watchRowFromTarget(target) {
    var node = target;
    while (node && node !== el.stockWatchList) {
      if (node.getAttribute) {
        if (node.getAttribute('data-del')) return { del: node.getAttribute('data-del'), key: '' };
        if (node.getAttribute('data-key')) return { del: '', key: node.getAttribute('data-key') };
      }
      node = node.parentNode;
    }
    return { del: '', key: '' };
  }

  function stockTrendInfo(st, price) {
    if (!st || !(price > 0) || !st.bars || !st.bars.length) return null;
    return maSlopeInfo(price, st.bars, settings.trendMA, settings.trendSlope);
  }

  function stockTrendShort(trend, period) {
    if (!trend) return { text: '--', color: '#8A93A6' };
    if (trend.price > trend.ma) {
      return trend.slopeUp
        ? { text: '多头', color: '#22C55E' }
        : { text: '站上·斜率弱', color: '#F59E0B' };
    }
    return { text: '跌破MA' + period, color: '#EF4444' };
  }

  function stockTdDaily(st) {
    if (!st) return null;
    if (st.indicators && st.indicators.latest) {
      return { up: st.indicators.latest.tdUp || 0, down: st.indicators.latest.tdDown || 0 };
    }
    return tdCountsForBars(st.bars);
  }

  function metricCell(k, v, color) {
    return '<div class="metric"><div class="k">' + k + '</div><div class="v"' +
      (color ? ' style="color:' + color + '"' : '') + '>' + v + '</div></div>';
  }

  function renderWatchList() {
    if (!el.stockWatchList) return;
    el.stockWatchCount.textContent = watchlist.length + ' 只';
    if (!watchlist.length) {
      watchLongPressKey = '';
      el.stockWatchList.innerHTML = '<div class="empty-list">暂无自选，搜索股票后点击「＋自选」</div>';
      return;
    }
    var period = settings.trendMA || 20;
    var html = '';
    for (var i = 0; i < watchlist.length; i++) {
      var item = watchlist[i];
      var key = stockKeyOf(item.market, item.code);
      var st = stockStateFor(item);
      var q = st.quote;
      var price = q && q.price ? q.price : 0;
      var trend = stockTrendInfo(st, price);
      var tv = stockTrendShort(trend, period);
      var tdd = stockTdDaily(st);
      var pct = q && typeof q.changePct === 'number' ? q.changePct : 0;
      var pctCls = pct > 0 ? 'up' : (pct < 0 ? 'down' : 'flat');
      var priceColor = pct > 0 ? '#EF4444' : (pct < 0 ? '#22C55E' : '#E8EDF7');
      var trendHtml = trend
        ? '<span style="color:' + tv.color + '">' + tv.text + '</span>'
        : (st.bars.length
          ? '<span style="color:#8A93A6">MA' + period + ' --</span>'
          : '<span style="color:#8A93A6">' + (st.klineError ? '日线失败' : '日线加载中') + '</span>');
      var tdHtml = tdd
        ? '日线九转 <span style="color:' + tdColor(tdd) + '">' + tdShort(tdd) + '</span>'
        : '日线九转 <span style="color:#8A93A6">--</span>';
      var showDel = key === watchLongPressKey;
      var rowCls = 'wl-row' + (key === selectedStockKey ? ' active' : '') + (showDel ? ' show-del' : '');
      html += '<div class="' + rowCls + '" data-key="' + key + '">' +
        '<div class="wl-main">' +
          '<div class="wl-name">' + escHtml(item.name) +
          '<span>' + boardLabel(item) + item.code + '</span></div>' +
          '<div class="wl-sub">MA' + period + '趋势 ' + trendHtml + ' · ' + tdHtml + '</div>' +
        '</div>' +
        '<div class="wl-right">' +
          '<div class="wl-price"' + (price ? ' style="color:' + priceColor + '"' : '') + '>' +
          (price ? fmtStockPrice(price) : '--') + '</div>' +
          '<div class="wl-pct ' + pctCls + '">' + (price ? Q.formatPct(pct) : '--') + '</div>' +
        '</div>' +
        '<button class="wl-del" type="button" data-del="' + key + '">删除</button>' +
        '</div>';
    }
    el.stockWatchList.innerHTML = html;
  }

  function renderStockDetail() {
    if (!el.stockDetailBody) return;
    if (stockChartTouch) {
      stockChartDeferredRender = true;
      return;
    }
    var def = selectedStockDef();
    if (!def) {
      el.stockDetailTitle.textContent = '个股';
      el.stockDetailCode.textContent = '';
      el.stockDetailBody.__kcHtml = '';
      el.stockDetailBody.innerHTML = '<div class="empty-list">暂无自选股</div>';
      return;
    }
    var st = stockStateFor(def);
    var q = st.quote;
    var ind = st.indicators;
    var period = settings.trendMA || 20;
    var price = q && q.price ? q.price : (st.bars.length ? st.bars[st.bars.length - 1].close : 0);
    var trend = stockTrendInfo(st, price);
    var tv = stockTrendShort(trend, period);
    var tdd = stockTdDaily(st);
    var td120 = st.td120;
    var pct = q && typeof q.changePct === 'number' ? q.changePct : null;
    var pctCls = pct === null || pct === 0 ? 'flat' : (pct > 0 ? 'up' : 'down');
    var priceColor = pct !== null && pct > 0 ? '#EF4444' : (pct !== null && pct < 0 ? '#22C55E' : '#E8EDF7');
    var isMinute = stockChartMode === 'minute';

    el.stockDetailTitle.textContent = def.name;
    el.stockDetailCode.textContent = boardLabel(def) + ' ' + def.code;

    var trendSub = trend
      ? 'MA' + period + ' ' + fmtStockPrice(trend.ma) +
        ' · ' + (trend.slopeUp ? '斜率向上' : '斜率向下') + ' · 偏离 ' + Q.formatPct(trend.deviation)
      : (st.bars.length ? '日线数据不足' : (st.klineError || '等待日线数据'));
    var tdDailySub = tdd ? tdDetailText(tdd) : (st.bars.length ? '数据不足' : (st.klineError || '等待日线数据'));
    var td120Sub = td120 ? tdDetailText(td120) : (st.kline120Error || '等待120分数据');

    var html = '<div class="idx-card primary">' +
      '<div class="idx-head"><div class="idx-name">' + escHtml(def.name) +
      '<span>' + boardLabel(def) + ' ' + def.code + '</span></div>' +
      '<div class="idx-price"' + (price ? ' style="color:' + priceColor + '"' : '') + '>' +
      (price ? fmtStockPrice(price) : '--') +
      '<span class="' + pctCls + '">' + (pct !== null ? Q.formatPct(pct) : '') + '</span></div></div>' +
      (q ? '<div class="note" style="margin-top:4px">开 ' + fmtStockPrice(q.open) +
        ' · 高 ' + fmtStockPrice(q.high) + ' · 低 ' + fmtStockPrice(q.low) +
        ' · 量 ' + (q.volumeLots ? Q.formatMoney(q.volumeLots / 10000) + '万手' : '--') +
        (q.live ? '' : ' · 缓存') + '</div>' : '') +
    '</div>';

    html += '<div class="chart-tabs">' +
      '<button class="chart-tab' + (isMinute ? ' active' : '') + '" type="button" data-chart-mode="minute">分时图</button>' +
      '<button class="chart-tab' + (!isMinute ? ' active' : '') + '" type="button" data-chart-mode="kline">日K线</button>' +
    '</div>';

    if (isMinute) {
      html += '<div class="chart-wrap stock-chart-wrap"><canvas id="minuteChart"></canvas></div>' +
        '<div class="legend">' +
          '<span><i style="background:#E8EDF7"></i>分时价</span>' +
          '<span><i style="background:#F59E0B"></i>均价</span>' +
          '<span>虚线=昨收 · 红涨绿跌量能</span>' +
        '</div>';
    } else {
      html += '<div class="chart-wrap stock-chart-wrap"><canvas id="stockChart"></canvas></div>' +
        '<div class="legend">' +
          '<span><i style="background:#EF4444"></i>阳线</span>' +
          '<span><i style="background:#22C55E"></i>阴线</span>' +
          '<span><i style="background:#4C6FFF"></i>MA' + period + '</span>' +
          '<span><i style="background:#F59E0B"></i>MA60</span>' +
          '<span><i style="background:#A78BFA"></i>MA200</span>' +
          '<span>K线上方数字=高序列</span>' +
          '<span>K线下方数字=低序列</span>' +
          '<span>长按某根看当天 · 左右拖动看历史 · 双指缩放 · 双击复位</span>' +
        '</div>';
    }

    html += '<div class="idx-card" style="margin-top:10px"><div class="idx-grid" style="margin-top:0">' +
        '<div class="idx-cell"><div class="k">MA' + period + '趋势</div>' +
          '<div class="v" style="color:' + tv.color + '">' + tv.text + '</div>' +
          '<div class="s">' + trendSub + '</div></div>' +
        '<div class="idx-cell"><div class="k">日线九转</div>' +
          '<div class="v" style="color:' + tdColor(tdd) + '">' + tdShort(tdd) + '</div>' +
          '<div class="s">' + tdDailySub + '</div></div>' +
        '<div class="idx-cell"><div class="k">120分九转</div>' +
          '<div class="v" style="color:' + tdColor(td120) + '">' + tdShort(td120) + '</div>' +
          '<div class="s">' + td120Sub + '</div></div>' +
      '</div>' +
    '</div>';

    if (isMinute) {
      var mnt = st.minute;
      var lastAvg = null;
      if (mnt && mnt.points && mnt.points.length) lastAvg = mnt.points[mnt.points.length - 1].avg;
      var preC = q && q.preClose ? q.preClose : (mnt ? mnt.preClose : 0);
      var avgText = lastAvg ? fmtStockPrice(lastAvg) : '--';
      var avgColor = lastAvg && preC ? (lastAvg >= preC ? '#EF4444' : '#22C55E') : '';
      var ampText = '--';
      if (q && q.high && q.low && preC > 0) ampText = ((q.high - q.low) / preC * 100).toFixed(2) + '%';
      var amtText = '--';
      if (q && q.amount > 0) {
        amtText = q.amount >= 1e8
          ? (q.amount / 1e8).toFixed(2) + '亿'
          : (q.amount / 1e4).toFixed(0) + '万';
      }
      html += '<div class="metrics">' +
        metricCell('今开', q ? fmtStockPrice(q.open) : '--', '') +
        metricCell('昨收', preC ? fmtStockPrice(preC) : '--', '') +
        metricCell('最高', q ? fmtStockPrice(q.high) : '--', '#EF4444') +
        metricCell('最低', q ? fmtStockPrice(q.low) : '--', '#22C55E') +
        metricCell('分时均价', avgText, avgColor) +
        metricCell('振幅', ampText, '') +
        metricCell('成交量', q && q.volumeLots ? Q.formatMoney(q.volumeLots / 10000) + '万手' : '--', '') +
        metricCell('成交额', amtText, '') +
      '</div>';
      html += '<div class="note">分时图：白线为最新价、橙线为均价（成交额/成交量）、虚线为昨收，下方为每分钟成交量（红涨绿跌）。' +
        '分时数据来自腾讯行情，交易时段约每5秒实时刷新。MA' + period + '趋势与九转以日线/120分K计算，仅作指标参考，不构成买卖依据。</div>';
    } else {
      var m = ind ? ind.latest : null;
      var maColor = m && m.maTrend && price ? (price >= m.maTrend ? '#22C55E' : '#EF4444') : '#8A93A6';
      var biasText = trend ? Q.formatPct(trend.deviation) : '--';
      var biasColor = trend ? (trend.deviation >= 0 ? '#EF4444' : '#22C55E') : '#8A93A6';
      var ma200Color = m && m.ma200 && price ? (price >= m.ma200 ? '#22C55E' : '#F59E0B') : '#8A93A6';
      var atrText = m && m.atr
        ? fmtStockPrice(m.atr) + (price ? '（' + (m.atr / price * 100).toFixed(1) + '%）' : '') : '--';
      var rsiText = '--';
      var rsiColor = '';
      if (m && m.rsi !== null && m.rsi !== undefined) {
        rsiText = m.rsi.toFixed(1) + ' ' + (m.rsi >= 70 ? '超买' : (m.rsi <= 30 ? '超卖' : '中性'));
        rsiColor = m.rsi >= 70 ? '#EF4444' : (m.rsi <= 30 ? '#22C55E' : '');
      }
      var bollText = '--';
      var bollColor = '';
      if (m && m.bollUpper && m.bollLower && price) {
        var pos = Math.max(0, Math.min(100, (price - m.bollLower) / (m.bollUpper - m.bollLower) * 100));
        bollText = (pos <= 20 ? '下轨 ' : (pos >= 80 ? '上轨 ' : '中轨 ')) + pos.toFixed(0) + '%';
        bollColor = pos <= 20 ? '#22C55E' : (pos >= 80 ? '#EF4444' : '');
      }
      var volText = '--';
      if (q && q.volumeLots) volText = Q.formatMoney(q.volumeLots / 10000) + '万手';
      else if (st.bars.length) volText = Q.formatMoney(st.bars[st.bars.length - 1].volume / 10000) + '万手';

      html += '<div class="metrics">' +
        metricCell('MA' + period, m && m.maTrend ? fmtStockPrice(m.maTrend) : '--', maColor) +
        metricCell('偏离MA' + period, biasText, biasColor) +
        metricCell('MA60', m && m.ma60 ? fmtStockPrice(m.ma60) : '--', '') +
        metricCell('MA200', m && m.ma200 ? fmtStockPrice(m.ma200) : '--', ma200Color) +
        metricCell('ATR14', atrText, '') +
        metricCell('RSI14', rsiText, rsiColor) +
        metricCell('布林带位置', bollText, bollColor) +
        metricCell('成交量', volText, '') +
      '</div>';

      html += '<div class="note">九转：连续9根收盘低于（低9）/高于（高9）4根前收盘，低9偏底部参考、高9偏顶部参考。' +
        'MA' + period + '趋势：现价站上MA' + period + '且MA' + period + '向上为多头，跌破MA' + period + '走弱。' +
        '九转与MA均只作指标参考，不构成买卖依据。</div>';
    }

    if (el.stockDetailBody.__kcHtml !== html) {
      el.stockDetailBody.__kcHtml = html;
      el.stockDetailBody.innerHTML = html;
    }
  }

  function renderStockChart() {
    stockChartGeom = null;
    var canvas = document.getElementById('stockChart');
    if (!canvas) return;
    var wrap = canvas.parentElement;
    var width = wrap.clientWidth;
    var height = wrap.clientHeight;
    if (!width || !height) return;
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    var def = selectedStockDef();
    var st = def ? stockStateFor(def) : null;
    if (!st || !st.bars.length || !st.indicators) {
      ctx.fillStyle = '#5F6B80';
      ctx.font = '11px sans-serif';
      ctx.fillText(st && st.klineError ? st.klineError : '暂无K线数据', 12, height / 2);
      return;
    }
    var list = st.bars;
    var ind = st.indicators;
    var total = list.length;
    var autoCount = Math.min(total, Math.max(36, Math.floor((width - 8) / 6.4)));
    var minCount = Math.min(total, CHART_MIN_BARS);
    var maxCount = Math.min(total, CHART_MAX_BARS);
    var count = stockChartCount > 0 ? Math.round(stockChartCount) : autoCount;
    if (count < minCount) count = minCount;
    if (count > maxCount) count = maxCount;
    var maxBack = Math.max(0, total - count);
    var back = Math.round(stockChartBack);
    if (!isFinite(back) || back < 0) back = 0;
    if (back > maxBack) back = maxBack;
    stockChartCount = count;
    stockChartBack = back;
    var end = total - back;
    var start = end - count;
    var min = Infinity;
    var max = -Infinity;
    for (var i = start; i < end; i++) {
      if (list[i].low < min) min = list[i].low;
      if (list[i].high > max) max = list[i].high;
      var mas = [ind.maTrend[i], ind.ma60[i], ind.ma200[i]];
      for (var s = 0; s < mas.length; s++) {
        var mv = mas[s];
        if (mv === null || mv === undefined || isNaN(mv)) continue;
        if (mv < min) min = mv;
        if (mv > max) max = mv;
      }
    }
    if (!isFinite(min) || !isFinite(max) || min >= max) {
      ctx.fillStyle = '#5F6B80';
      ctx.font = '11px sans-serif';
      ctx.fillText('数据不足', 12, height / 2);
      return;
    }
    var pad = (max - min) * 0.06;
    min -= pad;
    max += pad;
    var top = 20;
    var bottom = height - 20;
    var left = 4;
    var right = width - 4;
    var slot = (right - left) / count;
    var candleW = Math.max(1.5, Math.min(6, slot * 0.62));
    stockChartGeom = {
      left: left, right: right, top: top, bottom: bottom, slot: slot, count: count, total: total,
      autoCount: autoCount, minCount: minCount, maxCount: maxCount,
      min: min, max: max, start: start, end: end, candleW: candleW, width: width, height: height
    };
    function xAt(idx) {
      return left + (idx - start + 0.5) * slot;
    }
    function yAt(value) {
      return top + (max - value) / (max - min) * (bottom - top);
    }
    ctx.strokeStyle = 'rgba(35,44,61,0.9)';
    ctx.lineWidth = 1;
    for (var g = 0; g <= 3; g++) {
      var gy = top + (bottom - top) * g / 3;
      ctx.beginPath();
      ctx.moveTo(left, gy);
      ctx.lineTo(right, gy);
      ctx.stroke();
    }
    for (var j = start; j < end; j++) {
      var bar = list[j];
      var x = xAt(j);
      var up = bar.close >= bar.open;
      var color = up ? '#EF4444' : '#22C55E';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, yAt(bar.high));
      ctx.lineTo(x, yAt(bar.low));
      ctx.stroke();
      var yO = yAt(bar.open);
      var yC = yAt(bar.close);
      var bodyTop = Math.min(yO, yC);
      var bodyH = Math.max(1, Math.abs(yC - yO));
      ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyH);
    }
    function drawMa(arr, color, lineWidth) {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      var started = false;
      for (var j2 = start; j2 < end; j2++) {
        var v = arr[j2];
        if (v === null || v === undefined || isNaN(v)) continue;
        var xx = xAt(j2);
        var yy = yAt(v);
        if (!started) {
          ctx.moveTo(xx, yy);
          started = true;
        } else {
          ctx.lineTo(xx, yy);
        }
      }
      ctx.stroke();
    }
    drawMa(ind.ma200, '#A78BFA', 1);
    drawMa(ind.ma60, '#F59E0B', 1);
    drawMa(ind.maTrend, '#4C6FFF', 1.4);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 8px sans-serif';
    if (slot >= 4.2) for (var k = start; k < end; k++) {
      var b = list[k];
      var u = ind.td.up[k] || 0;
      var d = ind.td.down[k] || 0;
      var cx = xAt(k);
      if (u > 0) {
        var uy = Math.max(8, yAt(b.high) - 7);
        if (u >= 9) {
          ctx.beginPath();
          ctx.arc(cx, uy, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(34,197,94,0.22)';
          ctx.fill();
          ctx.fillStyle = '#22C55E';
        } else {
          ctx.fillStyle = 'rgba(34,197,94,0.85)';
        }
        ctx.fillText(String(u), cx, uy);
      } else if (d > 0) {
        var dy = Math.min(height - 8, yAt(b.low) + 8);
        if (d >= 9) {
          ctx.beginPath();
          ctx.arc(cx, dy, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(239,68,68,0.22)';
          ctx.fill();
          ctx.fillStyle = '#EF4444';
        } else {
          ctx.fillStyle = 'rgba(239,68,68,0.85)';
        }
        ctx.fillText(String(d), cx, dy);
      }
    }
    var lastClose = list[end - 1].close;
    ctx.strokeStyle = 'rgba(232,237,247,0.28)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(left, yAt(lastClose));
    ctx.lineTo(right, yAt(lastClose));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '9px sans-serif';
    ctx.fillStyle = '#8A93A6';
    ctx.fillText(fmtStockPrice(max), 6, 11);
    ctx.fillText(fmtStockPrice(min), 6, height - 4);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#E8EDF7';
    ctx.fillText(fmtStockPrice(lastClose), width - 6, 11);
    if (!stockChartCross) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#8A93A6';
      ctx.font = '9px sans-serif';
      ctx.fillText(String(list[start].date || '') + ' ~ ' + String(list[end - 1].date || ''), width / 2, 11);
    }

    if (stockChartCross) {
      var cIdx = stockChartCross.idx;
      if (cIdx < start || cIdx >= end || cIdx < 0 || cIdx >= total) {
        stockChartCross = null;
      } else {
        var cBar = list[cIdx];
        var cX = xAt(cIdx);
        var cY = stockChartCross.y;
        if (typeof cY !== 'number' || isNaN(cY)) cY = yAt(cBar.close);
        if (cY < top) cY = top;
        if (cY > bottom) cY = bottom;
        ctx.save();
        ctx.strokeStyle = 'rgba(232,237,247,0.6)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(cX, top);
        ctx.lineTo(cX, bottom);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(left, cY);
        ctx.lineTo(right, cY);
        ctx.stroke();
        ctx.setLineDash([]);
        var closeY = yAt(cBar.close);
        ctx.beginPath();
        ctx.arc(cX, closeY, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        var crossPrice = max - (cY - top) / Math.max(1, bottom - top) * (max - min);
        var tagText = fmtStockPrice(crossPrice);
        ctx.font = 'bold 9px sans-serif';
        var tagW = Math.max(34, ctx.measureText(tagText).width + 8);
        var tagH = 14;
        var tagX = right - tagW;
        var tagY = Math.max(0, Math.min(height - tagH, cY - tagH / 2));
        ctx.fillStyle = '#4C6FFF';
        ctx.fillRect(tagX, tagY, tagW, tagH);
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tagText, tagX + tagW / 2, tagY + tagH / 2 + 0.5);

        var prevBar = cIdx > 0 ? list[cIdx - 1] : null;
        var pctVal = prevBar && prevBar.close ? (cBar.close - prevBar.close) / prevBar.close * 100 : null;
        var ampVal = prevBar && prevBar.close ? (cBar.high - cBar.low) / prevBar.close * 100 : null;
        var pctTxt = pctVal === null ? '--' : ((pctVal > 0 ? '+' : '') + pctVal.toFixed(2) + '%');
        var pctCol = pctVal === null ? '#E8EDF7' : (pctVal > 0 ? '#EF4444' : (pctVal < 0 ? '#22C55E' : '#E8EDF7'));
        var ampTxt = ampVal === null ? '--' : ampVal.toFixed(2) + '%';
        var volTxt = Q.formatMoney((cBar.volume || 0) / 10000) + '万手';
        var bx = left + 2;
        var by = 2;
        var bw = 152;
        var bh = 62;
        traceRoundRect(ctx, bx, by, bw, bh, 7);
        ctx.fillStyle = 'rgba(11,18,32,0.93)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(76,111,255,0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.textBaseline = 'alphabetic';
        ctx.textAlign = 'left';
        ctx.font = 'bold 10px sans-serif';
        ctx.fillStyle = '#E8EDF7';
        ctx.fillText(String(cBar.date || ''), bx + 6, by + 14);
        ctx.textAlign = 'right';
        ctx.fillStyle = pctCol;
        ctx.fillText(pctTxt, bx + bw - 6, by + 14);
        function crossRow(label1, val1, col1, label2, val2, col2, baseY) {
          ctx.textAlign = 'left';
          ctx.font = '9px sans-serif';
          ctx.fillStyle = '#8A93A6';
          ctx.fillText(label1, bx + 6, baseY);
          var lw1 = ctx.measureText(label1).width;
          ctx.font = 'bold 9px sans-serif';
          ctx.fillStyle = col1 || '#E8EDF7';
          ctx.fillText(val1, bx + 6 + lw1 + 3, baseY);
          if (label2) {
            ctx.font = '9px sans-serif';
            ctx.fillStyle = '#8A93A6';
            ctx.fillText(label2, bx + 78, baseY);
            var lw2 = ctx.measureText(label2).width;
            ctx.font = 'bold 9px sans-serif';
            ctx.fillStyle = col2 || '#E8EDF7';
            ctx.fillText(val2, bx + 78 + lw2 + 3, baseY);
          }
        }
        var barCol = cBar.close >= cBar.open ? '#EF4444' : '#22C55E';
        crossRow('开', fmtStockPrice(cBar.open), barCol, '高', fmtStockPrice(cBar.high), '#EF4444', by + 28);
        crossRow('低', fmtStockPrice(cBar.low), '#22C55E', '收', fmtStockPrice(cBar.close), barCol, by + 41);
        crossRow('量', volTxt, '#E8EDF7', '振', ampTxt, '#E8EDF7', by + 54);
        ctx.restore();
      }
    }
  }

  function traceRoundRect(ctx, rx, ry, rw, rh, rr) {
    ctx.beginPath();
    ctx.moveTo(rx + rr, ry);
    ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rr);
    ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rr);
    ctx.arcTo(rx, ry + rh, rx, ry, rr);
    ctx.arcTo(rx, ry, rx + rw, ry, rr);
    ctx.closePath();
  }

  function clearStockChartHold() {
    if (stockChartTouch && stockChartTouch.holdTimer) {
      window.clearTimeout(stockChartTouch.holdTimer);
      stockChartTouch.holdTimer = 0;
    }
  }

  function chartLocalPoint(clientX, clientY) {
    var cv = document.getElementById('stockChart');
    if (!cv) return null;
    var rect = cv.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  function chartCrossAt(localX, localY, geom) {
    var g = geom || stockChartGeom;
    if (!g || !g.slot) return null;
    var idx = g.start + Math.floor((localX - g.left) / Math.max(0.01, g.slot));
    if (idx < g.start) idx = g.start;
    if (idx > g.end - 1) idx = g.end - 1;
    var y = localY;
    if (typeof y !== 'number' || isNaN(y)) y = g.top;
    if (y < g.top) y = g.top;
    if (y > g.bottom) y = g.bottom;
    return { idx: idx, y: y };
  }

  function clampChartBack(n, geom) {
    var mb = Math.max(0, geom.total - geom.count);
    if (!isFinite(n)) n = 0;
    n = Math.round(n);
    if (n < 0) n = 0;
    if (n > mb) n = mb;
    return n;
  }

  function chartApplyZoom(newCount, anchorFrac, startCount, startBack, total) {
    var minC = Math.min(total, CHART_MIN_BARS);
    var maxC = Math.min(total, CHART_MAX_BARS);
    var c = Math.round(newCount);
    if (!isFinite(c)) c = startCount;
    if (c < minC) c = minC;
    if (c > maxC) c = maxC;
    var end0 = total - startBack;
    var start0 = end0 - startCount;
    var anchorIdx = start0 + anchorFrac * startCount;
    var newStart = anchorIdx - anchorFrac * c;
    var newBack = total - (newStart + c);
    stockChartCount = c;
    stockChartBack = clampChartBack(newBack, { total: total, count: c });
    renderStockChart();
  }

  function finishChartGesture() {
    clearStockChartHold();
    var hadCross = !!stockChartCross;
    stockChartCross = null;
    stockChartTouch = null;
    if (stockChartDeferredRender) {
      stockChartDeferredRender = false;
      renderDetailViews();
    } else if (hadCross) {
      renderStockChart();
    }
  }

  function isStockChartTarget(ev) {
    return !!(ev && ev.target && ev.target.id === 'stockChart');
  }

  function chartTouchPinchState(ev, geom) {
    var t0 = ev.touches[0];
    var t1 = ev.touches[1];
    var dx = t1.clientX - t0.clientX;
    var dy = t1.clientY - t0.clientY;
    var dist = Math.sqrt(dx * dx + dy * dy);
    var midX = (t0.clientX + t1.clientX) / 2;
    var rect = ev.target && ev.target.getBoundingClientRect ? ev.target.getBoundingClientRect() : null;
    var localX = rect ? midX - rect.left : midX;
    var frac = (localX - geom.left) / Math.max(1, geom.right - geom.left);
    if (frac < 0) frac = 0;
    if (frac > 1) frac = 1;
    return {
      mode: 'pinch', startDist: Math.max(1, dist), startCount: geom.count,
      startBack: stockChartBack, anchorFrac: frac, total: geom.total
    };
  }

  function onStockChartTouchStart(ev) {
    if (stockChartMode !== 'kline' || !stockDetailOpen) return;
    if (!isStockChartTarget(ev) || !stockChartGeom) return;
    if (ev.touches.length === 1) {
      clearStockChartHold();
      var t0 = ev.touches[0];
      stockChartTouch = {
        mode: 'hold', startX: t0.clientX, startY: t0.clientY,
        startBack: stockChartBack, moved: false, holdTimer: 0
      };
      var hsx = t0.clientX;
      var hsy = t0.clientY;
      stockChartTouch.holdTimer = window.setTimeout(function () {
        if (!stockChartTouch || stockChartTouch.mode !== 'hold' || stockChartTouch.moved) return;
        stockChartTouch.holdTimer = 0;
        if (stockChartMode !== 'kline' || !stockDetailOpen || !stockChartGeom) return;
        var lp = chartLocalPoint(hsx, hsy);
        if (!lp) return;
        var cr = chartCrossAt(lp.x, lp.y);
        if (!cr) return;
        stockChartTouch.mode = 'cross';
        stockChartCross = cr;
        renderStockChart();
      }, CHART_HOLD_MS);
    } else if (ev.touches.length >= 2) {
      clearStockChartHold();
      stockChartCross = null;
      stockChartTouch = chartTouchPinchState(ev, stockChartGeom);
      if (ev.cancelable) ev.preventDefault();
    }
  }

  function onStockChartTouchMove(ev) {
    if (!stockChartTouch || stockChartMode !== 'kline' || !stockDetailOpen) return;
    if (ev.touches.length >= 2) {
      if (stockChartTouch.mode !== 'pinch') {
        if (!stockChartGeom) return;
        clearStockChartHold();
        stockChartCross = null;
        stockChartTouch = chartTouchPinchState(ev, stockChartGeom);
      }
      var t0 = ev.touches[0];
      var t1 = ev.touches[1];
      var dx = t1.clientX - t0.clientX;
      var dy = t1.clientY - t0.clientY;
      var dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 1) return;
      if (ev.cancelable) ev.preventDefault();
      chartApplyZoom(stockChartTouch.startCount * stockChartTouch.startDist / dist,
        stockChartTouch.anchorFrac, stockChartTouch.startCount, stockChartTouch.startBack, stockChartTouch.total);
      return;
    }
    if (ev.touches.length !== 1) return;
    if (stockChartTouch.mode === 'cross') {
      var tc = ev.touches[0];
      var lpc = chartLocalPoint(tc.clientX, tc.clientY);
      if (lpc) {
        var crc = chartCrossAt(lpc.x, lpc.y);
        if (crc) {
          stockChartCross = crc;
          if (ev.cancelable) ev.preventDefault();
          renderStockChart();
        }
      }
      return;
    }
    if (stockChartTouch.mode !== 'drag' && stockChartTouch.mode !== 'hold') return;
    var tx = ev.touches[0].clientX;
    var ty = ev.touches[0].clientY;
    var mx = tx - stockChartTouch.startX;
    var my = ty - stockChartTouch.startY;
    if (!stockChartTouch.moved) {
      if (Math.abs(mx) < 6 && Math.abs(my) < 6) return;
      clearStockChartHold();
      if (Math.abs(my) > Math.abs(mx) * 1.2) {
        stockChartTouch = null;
        return;
      }
      stockChartTouch.mode = 'drag';
      stockChartTouch.moved = true;
    }
    if (ev.cancelable) ev.preventDefault();
    var g = stockChartGeom;
    if (!g) return;
    var gslot = g.slot > 0 ? g.slot : 1;
    var nextBack = clampChartBack(stockChartTouch.startBack + mx / gslot, g);
    if (nextBack !== stockChartBack) {
      stockChartBack = nextBack;
      renderStockChart();
    }
  }

  function onStockChartTouchEnd(ev) {
    if (!stockChartTouch) return;
    if (stockChartTouch.mode === 'cross') {
      if (ev.type === 'touchcancel' || (ev.touches && ev.touches.length === 0)) {
        finishChartGesture();
      }
      return;
    }
    if (ev.touches && ev.touches.length >= 1) {
      if (stockChartTouch.mode === 'pinch') {
        var t = ev.touches[0];
        stockChartTouch = {
          mode: 'drag', startX: t.clientX, startY: t.clientY,
          startBack: stockChartBack, moved: true
        };
      }
      return;
    }
    clearStockChartHold();
    if (ev.type === 'touchend' && !stockChartTouch.moved &&
      (stockChartTouch.mode === 'drag' || stockChartTouch.mode === 'hold')) {
      var now = Date.now();
      if (chartLastTap && now - chartLastTap < 320) {
        chartLastTap = 0;
        stockChartCount = 0;
        stockChartBack = 0;
        finishChartGesture();
        renderStockChart();
        return;
      }
      chartLastTap = now;
    }
    finishChartGesture();
  }

  function onStockChartMouseDown(ev) {
    if (stockChartMode !== 'kline' || !stockDetailOpen) return;
    if (!isStockChartTarget(ev) || !stockChartGeom) return;
    if (ev.button !== undefined && ev.button !== 0) return;
    var startX = ev.clientX;
    var startY = ev.clientY;
    var startBack = stockChartBack;
    var moved = false;
    var crossMode = false;
    var holdTimer = window.setTimeout(function () {
      holdTimer = 0;
      if (moved || !stockChartGeom) return;
      var lp = chartLocalPoint(startX, startY);
      if (!lp) return;
      var cr = chartCrossAt(lp.x, lp.y);
      if (!cr) return;
      crossMode = true;
      stockChartCross = cr;
      renderStockChart();
    }, CHART_HOLD_MS);
    function onMove(e2) {
      if (crossMode) {
        var lpc = chartLocalPoint(e2.clientX, e2.clientY);
        if (lpc) {
          var crc = chartCrossAt(lpc.x, lpc.y);
          if (crc) {
            stockChartCross = crc;
            if (e2.cancelable) e2.preventDefault();
            renderStockChart();
          }
        }
        return;
      }
      var mx = e2.clientX - startX;
      var my = e2.clientY - startY;
      if (!moved) {
        if (Math.abs(mx) < 4 && Math.abs(my) < 4) return;
        if (holdTimer) {
          window.clearTimeout(holdTimer);
          holdTimer = 0;
        }
        moved = true;
      }
      if (e2.cancelable) e2.preventDefault();
      if (!stockChartGeom || stockChartGeom.slot <= 0) return;
      var nb = clampChartBack(startBack + mx / stockChartGeom.slot, stockChartGeom);
      if (nb !== stockChartBack) {
        stockChartBack = nb;
        renderStockChart();
      }
    }
    function onUp() {
      if (holdTimer) {
        window.clearTimeout(holdTimer);
        holdTimer = 0;
      }
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (stockChartCross) {
        stockChartCross = null;
        renderStockChart();
      }
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function onStockChartWheel(ev) {
    if (stockChartMode !== 'kline' || !stockDetailOpen) return;
    if (!isStockChartTarget(ev) || !stockChartGeom) return;
    if (ev.cancelable) ev.preventDefault();
    var g = stockChartGeom;
    var rect = ev.target.getBoundingClientRect();
    var frac = (ev.clientX - rect.left - g.left) / Math.max(1, g.right - g.left);
    if (frac < 0) frac = 0;
    if (frac > 1) frac = 1;
    var factor = ev.deltaY < 0 ? 0.85 : 1.18;
    chartApplyZoom(g.count * factor, frac, g.count, stockChartBack, g.total);
  }

  function minuteSlot(t) {
    var s = String(t || '');
    if (s.length < 4) return -1;
    var mins = Number(s.slice(0, 2)) * 60 + Number(s.slice(2, 4));
    if (!isFinite(mins)) return -1;
    var open = 9 * 60 + 30;
    var noon = 11 * 60 + 30;
    var afternoon = 13 * 60;
    if (mins <= noon) return Math.max(0, Math.min(120, mins - open));
    if (mins >= afternoon) return Math.max(121, Math.min(241, 121 + (mins - afternoon)));
    return 120;
  }

  function renderMinuteChart() {
    var canvas = document.getElementById('minuteChart');
    if (!canvas) return;
    var wrap = canvas.parentElement;
    var width = wrap.clientWidth;
    var height = wrap.clientHeight;
    if (!width || !height) return;
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    var def = selectedStockDef();
    var st = def ? stockStateFor(def) : null;
    var mnt = st ? st.minute : null;
    if (!mnt || !mnt.points || !mnt.points.length) {
      ctx.fillStyle = '#5F6B80';
      ctx.font = '11px sans-serif';
      ctx.fillText(st && st.minuteError ? st.minuteError : '分时加载中...', 12, height / 2);
      return;
    }
    var pts = mnt.points;
    var prev = mnt.preClose > 0 ? mnt.preClose : pts[0].price;
    var maxDev = 0;
    for (var i = 0; i < pts.length; i++) {
      var d1 = Math.abs(pts[i].price - prev);
      var d2 = Math.abs(pts[i].avg - prev);
      if (d1 > maxDev) maxDev = d1;
      if (isFinite(d2) && d2 > maxDev) maxDev = d2;
    }
    if (!(maxDev > 0)) maxDev = prev * 0.01;
    var dev = maxDev * 1.1;
    var yMax = prev + dev;
    var yMin = prev - dev;
    var left = 4;
    var right = width - 4;
    var top = 16;
    var priceBottom = height - 62;
    var volTop = priceBottom + 10;
    var volBottom = height - 20;
    function slotX(slot) {
      return left + slot / 241 * (right - left);
    }
    function yAt(v) {
      return top + (yMax - v) / (yMax - yMin) * (priceBottom - top);
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(35,44,61,0.9)';
    for (var g = 0; g <= 4; g++) {
      var gy = top + (priceBottom - top) * g / 4;
      ctx.beginPath();
      ctx.moveTo(left, gy);
      ctx.lineTo(right, gy);
      ctx.stroke();
    }
    var py = yAt(prev);
    ctx.strokeStyle = 'rgba(232,237,247,0.35)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(left, py);
    ctx.lineTo(right, py);
    ctx.stroke();
    ctx.setLineDash([]);
    var maxDv = 0;
    var dvs = new Array(pts.length);
    for (var k = 0; k < pts.length; k++) {
      var dv = k === 0 ? pts[k].vol : pts[k].vol - pts[k - 1].vol;
      if (!(dv > 0)) dv = 0;
      dvs[k] = dv;
      if (dv > maxDv) maxDv = dv;
    }
    if (!(maxDv > 0)) maxDv = 1;
    var barW = Math.max(1, (right - left) / 242 * 0.7);
    for (var v = 0; v < pts.length; v++) {
      var dv2 = dvs[v];
      if (!(dv2 > 0)) continue;
      var sx = slotX(minuteSlot(pts[v].t));
      var bh = Math.max(1, dv2 / maxDv * (volBottom - volTop));
      var upv = v === 0 ? pts[v].price >= prev : pts[v].price >= pts[v - 1].price;
      ctx.fillStyle = upv ? 'rgba(239,68,68,0.72)' : 'rgba(34,197,94,0.72)';
      ctx.fillRect(sx - barW / 2, volBottom - bh, barW, bh);
    }
    function drawMinuteLine(key, color, lineWidth) {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      var started = false;
      for (var p = 0; p < pts.length; p++) {
        var val = pts[p][key];
        if (val === null || val === undefined || isNaN(val)) continue;
        var x = slotX(minuteSlot(pts[p].t));
        var y = yAt(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }
    drawMinuteLine('avg', '#F59E0B', 1.1);
    drawMinuteLine('price', '#E8EDF7', 1.5);
    var lastPt = pts[pts.length - 1];
    ctx.fillStyle = lastPt.price >= prev ? '#EF4444' : '#22C55E';
    ctx.beginPath();
    ctx.arc(slotX(minuteSlot(lastPt.t)), yAt(lastPt.price), 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '9px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#8A93A6';
    ctx.fillText(fmtStockPrice(yMax), 6, top + 8);
    ctx.fillText(fmtStockPrice(yMin), 6, priceBottom - 3);
    ctx.fillText('量', 6, volTop + 6);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#EF4444';
    ctx.fillText('+' + ((yMax - prev) / prev * 100).toFixed(2) + '%', width - 6, top + 8);
    ctx.fillStyle = '#22C55E';
    ctx.fillText(((yMin - prev) / prev * 100).toFixed(2) + '%', width - 6, priceBottom - 3);
    ctx.fillStyle = '#8A93A6';
    ctx.fillText(fmtStockPrice(prev), width - 6, Math.max(top + 18, py - 3));
    ctx.font = '8px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('09:30', left, height - 5);
    ctx.textAlign = 'center';
    ctx.fillText('10:30', slotX(60), height - 5);
    ctx.fillText('11:30/13:00', slotX(120), height - 5);
    ctx.fillText('14:00', slotX(181), height - 5);
    ctx.textAlign = 'right';
    ctx.fillText('15:00', right, height - 5);
  }

  function renderStocks() {
    renderWatchList();
    if (stockDetailOpen) renderStockDetail();
  }

  function renderAlerts() {
    el.alertCount.textContent = alerts.length + ' 条';
    el.notifyToggle.checked = settings.notify === true;
    renderMonitorStatus();
    if (!alerts.length) {
      el.alertList.innerHTML = '<div class="empty-list">暂无提醒</div>';
      return;
    }
    var html = '';
    var limit = Math.min(50, alerts.length);
    for (var i = 0; i < limit; i++) {
      var alert = alerts[i];
      var tagClass = alert.type === 'buy' ? 'buy' : (alert.type === 'sell' ? 'sell' : (alert.type === 'warn' ? 'warn' : 'info'));
      html += '<div class="list-row"><div class="time">' + Q.timeStr(alert.time) +
        '</div><div class="body"><span class="tag ' + tagClass + '">' + alert.title +
        '</span><br>' + alert.message + '</div></div>';
    }
    el.alertList.innerHTML = html;
  }

  function renderSettings() {
    el.setSymbol.value = settings.symbol;
    el.setCapital.value = settings.capital;
    el.setCommission.value = settings.commission;
    el.setSlippage.value = settings.slippage;
    el.setDataMode.value = settings.dataMode;
    el.setProxyUrl.value = settings.proxyUrl;
    el.setKeepScreen.checked = settings.keepScreenOn;
    el.setTrendMA.value = settings.trendMA;
    el.setTrendSlope.value = settings.trendSlope;
    el.setTrendConfirm.checked = settings.trendConfirm;
    el.setTrendAutoSim.checked = settings.trendAutoSim;
    el.setBgMonitor.checked = settings.bgMonitor === true;
    el.notifyToggle.checked = settings.notify;
  }

  function renderChart() {
    var canvas = el.chart;
    if (!canvas) return;
    var wrap = canvas.parentElement;
    var width = wrap.clientWidth;
    var height = wrap.clientHeight;
    if (!width || !height) return;
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!bars.length || !indicators) {
      ctx.fillStyle = '#5F6B80';
      ctx.font = '11px sans-serif';
      ctx.fillText('暂无K线数据', 12, height / 2);
      return;
    }
    var count = Math.min(120, bars.length);
    var start = bars.length - count;
    var closes = indicators.closes;
    var series = [
      { arr: closes, color: '#E8EDF7', width: 1.6, dash: [] },
      { arr: indicators.ma20, color: '#4C6FFF', width: 1.2, dash: [] },
      { arr: indicators.ma60, color: '#F59E0B', width: 1.2, dash: [] },
      { arr: indicators.ma200, color: '#A78BFA', width: 1.2, dash: [] },
      { arr: indicators.boll.upper, color: 'rgba(239,68,68,0.55)', width: 1, dash: [3, 3] },
      { arr: indicators.boll.lower, color: 'rgba(34,197,94,0.55)', width: 1, dash: [3, 3] }
    ];
    var min = Infinity;
    var max = -Infinity;
    for (var s = 0; s < series.length; s++) {
      for (var i = start; i < bars.length; i++) {
        var v = series[s].arr[i];
        if (v === null || v === undefined || isNaN(v)) continue;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (!isFinite(min) || !isFinite(max) || min === max) {
      ctx.fillStyle = '#5F6B80';
      ctx.font = '11px sans-serif';
      ctx.fillText('数据不足', 12, height / 2);
      return;
    }
    var pad = (max - min) * 0.08;
    min -= pad;
    max += pad;
    var top = 10;
    var bottom = height - 10;
    var left = 4;
    var right = width - 4;
    function xAt(index) {
      return left + (index - start) / Math.max(1, count - 1) * (right - left);
    }
    function yAt(value) {
      return top + (max - value) / (max - min) * (bottom - top);
    }
    ctx.strokeStyle = 'rgba(35,44,61,0.9)';
    ctx.lineWidth = 1;
    for (var g = 0; g <= 3; g++) {
      var yy = top + (bottom - top) * g / 3;
      ctx.beginPath();
      ctx.moveTo(left, yy);
      ctx.lineTo(right, yy);
      ctx.stroke();
    }
    function drawSeries(arr, color, lineWidth, dash) {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.setLineDash(dash || []);
      var started = false;
      for (var i = start; i < bars.length; i++) {
        var v = arr[i];
        if (v === null || v === undefined || isNaN(v)) continue;
        var x = xAt(i);
        var y = yAt(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    drawSeries(series[4].arr, series[4].color, series[4].width, series[4].dash);
    drawSeries(series[5].arr, series[5].color, series[5].width, series[5].dash);
    drawSeries(series[3].arr, series[3].color, series[3].width, series[3].dash);
    drawSeries(series[2].arr, series[2].color, series[2].width, series[2].dash);
    drawSeries(series[1].arr, series[1].color, series[1].width, series[1].dash);
    drawSeries(series[0].arr, series[0].color, series[0].width, series[0].dash);
    var lastClose = closes[closes.length - 1];
    ctx.fillStyle = '#E8EDF7';
    ctx.beginPath();
    ctx.arc(xAt(bars.length - 1), yAt(lastClose), 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8A93A6';
    ctx.font = '9px sans-serif';
    ctx.fillText(Q.formatPrice(max), 6, 11);
    ctx.fillText(Q.formatPrice(min), 6, height - 4);
    ctx.fillStyle = '#E8EDF7';
    ctx.fillText(Q.formatPrice(lastClose), Math.max(6, width - 42), 11);
  }

  function renderAll() {
    el.modeBadge.textContent = autoSimLabel();
    if (stockDetailOpen) {
      renderDetailViews();
      return;
    }
    renderQuote();
    renderIndicators();
    renderTrend();
    renderOverviewTrend();
    renderOverviewPaper();
    renderIndexWatch();
    renderStocks();
    renderAlerts();
    if (currentTab === 'overview') renderChart();
  }

  function switchTab(tab) {
    if (tab === 'index' || !document.getElementById('tab-' + tab)) tab = 'stocks';
    watchLongPressKey = '';
    clearWatchPressTimer();
    currentTab = tab;
    var appRoot = document.getElementById('app');
    if (appRoot) {
      if (tab === 'stocks') appRoot.classList.add('hide-top');
      else appRoot.classList.remove('hide-top');
    }
    var panels = document.querySelectorAll('.panel');
    for (var i = 0; i < panels.length; i++) {
      if (panels[i].id === 'tab-' + tab) panels[i].classList.add('active');
      else panels[i].classList.remove('active');
    }
    var buttons = document.querySelectorAll('.tab-btn');
    for (var j = 0; j < buttons.length; j++) {
      if (buttons[j].getAttribute('data-tab') === tab) buttons[j].classList.add('active');
      else buttons[j].classList.remove('active');
    }
    document.getElementById('main').scrollTop = 0;
    if (tab === 'overview') renderChart();
    if (tab === 'trend') renderTrend();
    if (tab === 'stocks') {
      renderIndexWatch();
      renderStocks();
      if (stockDetailOpen) {
        if (stockChartMode === 'minute') renderMinuteChart();
        else renderStockChart();
      }
    }
    if (tab === 'settings') renderSettings();
    if (tab === 'alerts') renderAlerts();
  }

  function saveSettingsFromForm() {
    var symbol = String(el.setSymbol.value || '').replace(/\D/g, '').slice(0, 6);
    var capital = Number(el.setCapital.value);
    var commission = Number(el.setCommission.value);
    var slippage = Number(el.setSlippage.value);
    var proxyUrl = String(el.setProxyUrl.value || '').trim();
    var trendMA = Number(el.setTrendMA.value);
    var trendSlope = Number(el.setTrendSlope.value);
    if (symbol.length !== 6) { showToast('请输入6位ETF代码'); return; }
    if (!isFinite(capital) || capital < 1000) { showToast('总资金至少1000'); return; }
    if (!isFinite(commission) || commission < 0 || commission > 0.01) { showToast('佣金率0–1%'); return; }
    if (!isFinite(slippage) || slippage < 0 || slippage > 0.01) { showToast('滑点0–1%'); return; }
    if (!isFinite(trendMA) || trendMA < 5 || trendMA > 60) { showToast('趋势MA周期5–60'); return; }
    if (!isFinite(trendSlope) || trendSlope < 1 || trendSlope > 10) { showToast('趋势斜率回看1–10'); return; }
    if (proxyUrl && !/^https?:\/\//.test(proxyUrl)) { showToast('代理地址需以http://或https://开头'); return; }

    var symbolChanged = symbol !== settings.symbol;
    var capitalChanged = capital !== settings.capital;
    var trendParamsChanged = Math.round(trendMA) !== settings.trendMA ||
      Math.round(trendSlope) !== settings.trendSlope;
    var activity = trendPaper.trades.length > 0 || trendPaper.shares > 0;
    if ((symbolChanged || capitalChanged) && activity) {
      if (!window.confirm('修改标的或总资金会重置趋势模拟盘，继续？')) return;
    }

    settings.symbol = symbol;
    settings.capital = capital;
    settings.commission = commission;
    settings.minCommission = 5;
    settings.slippage = slippage;
    settings.proxyUrl = proxyUrl;
    settings.dataMode = el.setDataMode.value === 'proxy' ? 'proxy' : 'direct';
    settings.keepScreenOn = el.setKeepScreen.checked;
    settings.notify = el.notifyToggle.checked;
    settings.trendMA = Math.round(trendMA);
    settings.trendSlope = Math.round(trendSlope);
    settings.trendConfirm = el.setTrendConfirm.checked;
    settings.trendAutoSim = el.setTrendAutoSim.checked;
    settings.bgMonitor = el.setBgMonitor.checked;
    saveJson(KEYS.settings, settings);

    if (symbolChanged || capitalChanged) {
      trendPaper = newTrendPaper(settings.capital, settings.symbol);
      saveJson(KEYS.trendPaper, trendPaper);
      trendPending = null;
    }
    if (symbolChanged) {
      etfQuote = null;
      window.localStorage.removeItem(KEYS.etfQuote);
    }
    if (trendParamsChanged) {
      trendPending = null;
      recomputeAllStockIndicators();
    }

    applyKeepScreen();
    syncNativeMonitor();
    renderSettings();
    renderAll();
    showToast('设置已保存');
    refreshAll(true).then(schedule);
  }

  function testNotification() {
    if (window.AndroidBridge && window.AndroidBridge.notifyAlert) {
      try {
        window.AndroidBridge.notifyAlert('科创50趋势助手', '通知测试成功；实盘请自行在券商App下单。');
        addAlert('info', '通知测试', '已发送一条测试通知。');
        return;
      } catch (e) {}
    }
    showToast('当前环境不支持系统通知，仅显示应用内提醒');
  }

  function testAlarm() {
    if (window.AndroidBridge && window.AndroidBridge.startAlarm) {
      try {
        window.AndroidBridge.startAlarm('科创50 · 测试闹钟',
          '买入/卖出信号会持续响铃；点通知里的“停止闹钟”或App内“停止闹钟”结束。');
        showToast('测试闹钟已开始，直到手动停止');
        return;
      } catch (e) {}
    }
    showToast('当前环境不支持闹钟提醒');
  }

  function stopAlarm() {
    if (window.AndroidBridge && window.AndroidBridge.stopAlarm) {
      try {
        var hadAlarm = window.AndroidBridge.stopAlarm();
        showToast(hadAlarm ? '闹钟已停止' : '当前没有响铃的闹钟');
        return;
      } catch (e) {}
    }
    showToast('当前环境不支持闹钟提醒');
  }

  function bindEvents() {
    var tabs = document.querySelectorAll('.tab-btn');
    for (var i = 0; i < tabs.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          switchTab(btn.getAttribute('data-tab'));
        });
      })(tabs[i]);
    }
    document.getElementById('refreshBtn').addEventListener('click', function () {
      refreshAll(true).then(schedule);
    });
    document.getElementById('goTrendBtn').addEventListener('click', function () { switchTab('trend'); });
    el.overviewTrendBtn.addEventListener('click', function () { switchTab('trend'); });
    el.copyOrderBtn.addEventListener('click', function () {
      if (trendPending && !trendPending.executed && trendPending.text) {
        bridgeCopy(trendPending.text);
        showToast('已复制趋势下单信息');
      } else {
        showToast('当前没有待确认的趋势下单');
      }
    });
    document.getElementById('trendResetBtn').addEventListener('click', resetTrendPaper);
    el.trendManualBuyBtn.addEventListener('click', manualTrendBuy);
    el.trendManualSellBtn.addEventListener('click', manualTrendSell);
    el.trendSimBtn.addEventListener('click', simulateTrendPending);
    el.trendBrokerBtn.addEventListener('click', function () { openBrokerApp(); });
    el.trendBrokerOrderBtn.addEventListener('click', copyOrderAndOpenBroker);
    document.getElementById('alertsBrokerBtn').addEventListener('click', function () { openBrokerApp(); });
    el.trendCopyBtn.addEventListener('click', function () {
      if (trendPending && trendPending.text) {
        bridgeCopy(trendPending.text);
        showToast('已复制趋势下单信息');
      }
    });
    el.copySheetBtn.addEventListener('click', function () {
      var text = trendOrderSheetText();
      if (!text) {
        showToast('暂无可复制的挂单清单');
        return;
      }
      bridgeCopy(text);
      showToast('已复制今日挂单清单');
    });
    el.sheetBrokerBtn.addEventListener('click', function () {
      var text = trendOrderSheetText();
      if (!text) {
        showToast('暂无可复制的挂单清单');
        return;
      }
      bridgeCopy(text);
      var opened = openBrokerApp();
      if (opened) showToast('已复制挂单清单，正在打开汇金谷');
    });
    document.getElementById('testNotifyBtn').addEventListener('click', testNotification);
    document.getElementById('testAlarmBtn').addEventListener('click', testAlarm);
    document.getElementById('stopAlarmBtn').addEventListener('click', stopAlarm);
    document.getElementById('batteryExemptBtn').addEventListener('click', requestBatteryExemption);
    document.getElementById('batterySettingsBtn').addEventListener('click', function () {
      if (window.AndroidBridge && window.AndroidBridge.openBatterySettings) {
        try {
          window.AndroidBridge.openBatterySettings();
          return;
        } catch (e) {}
      }
      showToast('当前环境不支持后台设置');
    });
    document.getElementById('clearAlertsBtn').addEventListener('click', function () {
      if (!window.confirm('清空提醒记录？')) return;
      alerts = [];
      saveJson(KEYS.alerts, alerts);
      renderAlerts();
    });
    el.notifyToggle.addEventListener('change', function () {
      settings.notify = el.notifyToggle.checked;
      saveJson(KEYS.settings, settings);
      syncNativeMonitor();
      renderMonitorStatus();
    });
    document.getElementById('saveSettingsBtn').addEventListener('click', saveSettingsFromForm);
    document.getElementById('resetAllBtn').addEventListener('click', function () {
      if (!window.confirm('重置全部数据（设置、趋势模拟盘、提醒）？')) return;
      for (var key in KEYS) {
        if (KEYS.hasOwnProperty(key)) window.localStorage.removeItem(KEYS[key]);
      }
      window.location.reload();
    });
    document.addEventListener('visibilitychange', function () {
      syncNativeMonitor();
      if (!document.hidden) {
        mergeNativeMonitorEvents();
        renderAlerts();
        refreshAll(false).then(schedule);
      }
    });
    el.stockSearchBtn.addEventListener('click', searchStocks);
    el.stockSearchInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.keyCode === 13) {
        ev.preventDefault();
        searchStocks();
      }
    });
    el.stockSearchResults.addEventListener('click', function (ev) {
      var node = ev.target;
      while (node && node !== el.stockSearchResults && !(node.getAttribute && node.getAttribute('data-add-key'))) {
        node = node.parentNode;
      }
      if (!node || node === el.stockSearchResults) return;
      var key = node.getAttribute('data-add-key');
      var idx = Number(node.getAttribute('data-add-idx'));
      var item = stockSearchResults[idx];
      if (!item) return;
      if (watchIndexOf(key) >= 0) {
        selectStock(key);
        renderSearchResults();
        showToast('已自选，切换查看：' + item.name);
      } else {
        addAndSelectStock(item);
      }
    });
    function watchTouchPoint(ev) {
      var t = ev.touches && ev.touches[0] ? ev.touches[0] : ev;
      return { x: t.clientX || 0, y: t.clientY || 0 };
    }
    el.stockWatchList.addEventListener('touchstart', function (ev) {
      watchTouchActive = true;
      var info = watchRowFromTarget(ev.target);
      if (info.del) { clearWatchPressTimer(); suppressWatchClick = false; return; }
      var p = watchTouchPoint(ev);
      beginWatchPress(info.key, p.x, p.y);
    }, { passive: true });
    el.stockWatchList.addEventListener('touchmove', function (ev) {
      var p = watchTouchPoint(ev);
      moveWatchPress(p.x, p.y);
    }, { passive: true });
    el.stockWatchList.addEventListener('touchend', function () {
      clearWatchPressTimer();
      window.setTimeout(function () { watchTouchActive = false; }, 400);
    });
    el.stockWatchList.addEventListener('touchcancel', function () {
      clearWatchPressTimer();
      watchTouchActive = false;
    });
    el.stockWatchList.addEventListener('mousedown', function (ev) {
      if (watchTouchActive) return;
      var info = watchRowFromTarget(ev.target);
      if (info.del) { clearWatchPressTimer(); suppressWatchClick = false; return; }
      beginWatchPress(info.key, ev.clientX || 0, ev.clientY || 0);
    });
    el.stockWatchList.addEventListener('mousemove', function (ev) {
      if (!watchTouchActive) moveWatchPress(ev.clientX || 0, ev.clientY || 0);
    });
    el.stockWatchList.addEventListener('mouseup', function () {
      if (!watchTouchActive) clearWatchPressTimer();
    });
    el.stockWatchList.addEventListener('mouseleave', function () {
      if (!watchTouchActive) clearWatchPressTimer();
    });
    el.stockWatchList.addEventListener('click', function (ev) {
      var info = watchRowFromTarget(ev.target);
      if (suppressWatchClick) {
        suppressWatchClick = false;
        return;
      }
      if (info.del) {
        removeStock(info.del);
        return;
      }
      if (watchLongPressKey) {
        watchLongPressKey = '';
        renderWatchList();
        return;
      }
      if (info.key) openStockDetail(info.key);
    });
    el.stockBackBtn.addEventListener('click', function (ev) {
      if (ev && ev.cancelable) ev.preventDefault();
      requestCloseStockDetail();
    });
    el.stockBackBtn.addEventListener('touchend', function (ev) {
      if (ev.cancelable) ev.preventDefault();
      requestCloseStockDetail();
    }, { passive: false });
    window.addEventListener('popstate', function () {
      detailHistoryPushed = false;
      if (stockDetailOpen) closeStockDetail();
    });
    el.stockDetailBody.addEventListener('click', function (ev) {
      var node = ev.target;
      while (node && node !== el.stockDetailBody && !(node.getAttribute && node.getAttribute('data-chart-mode'))) {
        node = node.parentNode;
      }
      if (!node || node === el.stockDetailBody) return;
      setStockChartMode(node.getAttribute('data-chart-mode'));
    });
    el.stockDetailBody.addEventListener('touchstart', onStockChartTouchStart, { passive: false });
    el.stockDetailBody.addEventListener('touchmove', onStockChartTouchMove, { passive: false });
    el.stockDetailBody.addEventListener('touchend', onStockChartTouchEnd);
    el.stockDetailBody.addEventListener('touchcancel', onStockChartTouchEnd);
    el.stockDetailBody.addEventListener('mousedown', onStockChartMouseDown);
    el.stockDetailBody.addEventListener('wheel', onStockChartWheel, { passive: false });
    window.addEventListener('resize', function () {
      if (currentTab === 'overview') renderChart();
      if (stockDetailOpen) {
        if (stockChartMode === 'minute') renderMinuteChart();
        else renderStockChart();
      }
    });
  }

  function cleanupLegacyData() {
    try {
      var filtered = [];
      for (var i = 0; i < alerts.length; i++) {
        var text = String(alerts[i].title || '') + ' ' + String(alerts[i].message || '');
        if (/网格|第\d+格|布林|底仓/.test(text)) continue;
        filtered.push(alerts[i]);
      }
      if (filtered.length !== alerts.length) {
        alerts = filtered;
        saveJson(KEYS.alerts, alerts);
      }
      window.localStorage.removeItem(KEYS.grid);
      window.localStorage.removeItem(KEYS.paper);
      window.localStorage.removeItem(KEYS.quote);
    } catch (e) {}
  }

  function init() {
    cleanupLegacyData();
    mergeNativeMonitorEvents();
    bindEvents();
    renderSettings();
    if (bars.length) computeIndicators();
    if (bars120.length) computeIndicators120();
    renderAll();
    applyKeepScreen();
    syncNativeMonitor();
    setDataStatus('加载中...', false);
    refreshAll(true).then(schedule);
  }

  window.__kc50Debug = {
    setPrice: function (price) {
      price = Number(price);
      if (!price || !isFinite(price)) return false;
      if (!quote) {
        quote = {
          symbol: settings.symbol,
          name: 'DEBUG',
          price: price,
          preClose: price,
          open: price,
          high: price,
          low: price,
          change: 0,
          changePct: 0,
          volumeLots: 0,
          amount: 0,
          time: new Date(),
          live: true
        };
      }
      quote.price = price;
      quote.live = true;
      quote.fetchedAt = Date.now();
      debugForceSignals = true;
      onTrendTick();
      renderAll();
      return true;
    },
    setEtfPrice: function (price) {
      price = Number(price);
      if (!price || !isFinite(price)) return false;
      if (!etfQuote) {
        etfQuote = {
          symbol: settings.symbol,
          code: settings.symbol,
          market: 'sh',
          name: 'DEBUG ETF',
          price: price,
          preClose: price,
          open: price,
          high: price,
          low: price,
          change: 0,
          changePct: 0,
          volumeLots: 0,
          amount: 0,
          time: new Date(),
          live: true
        };
      }
      etfQuote.price = price;
      etfQuote.live = true;
      etfQuote.fetchedAt = Date.now();
      renderAll();
      return true;
    },
    makeTrendSellable: function () {
      if (trendPaper.shares > 0) {
        trendPaper.buyDate = '2000-01-01';
        saveJson(KEYS.trendPaper, trendPaper);
        renderAll();
      }
    },
    reset: function () {
      for (var key in KEYS) {
        if (KEYS.hasOwnProperty(key)) window.localStorage.removeItem(KEYS[key]);
      }
      window.location.reload();
    },
    stocks: function () {
      var items = [];
      for (var i = 0; i < watchlist.length; i++) {
        var it = watchlist[i];
        var key = stockKeyOf(it.market, it.code);
        var st = stockStates[key];
        var q = st && st.quote;
        var price = q && q.price ? q.price : 0;
        var trend = stockTrendInfo(st, price);
        var tv = stockTrendShort(trend, settings.trendMA || 20);
        var td = stockTdDaily(st);
        items.push({
          key: key,
          name: it.name,
          price: price,
          changePct: q ? q.changePct : null,
          bars: st ? st.bars.length : 0,
          bars120: st ? st.bars120.length : 0,
          ma: trend ? trend.ma : null,
          slopeUp: trend ? trend.slopeUp : null,
          deviation: trend ? trend.deviation : null,
          trend: tv.text,
          tdDaily: td,
          td120: st ? st.td120 : null,
          klineError: st ? st.klineError : '',
          kline120Error: st ? st.kline120Error : '',
          minutePoints: st && st.minute && st.minute.points ? st.minute.points.length : 0,
          minuteError: st ? st.minuteError : '',
          source: st ? st.quoteSource : ''
        });
      }
      return {
        selected: selectedStockKey, detailOpen: stockDetailOpen, chartMode: stockChartMode,
        items: items, searchResults: stockSearchResults
      };
    },
    openStockDetail: function (key) {
      openStockDetail(String(key || ''));
      return { detailOpen: stockDetailOpen, selected: selectedStockKey, chartMode: stockChartMode };
    },
    closeStockDetail: function () {
      closeStockDetail();
      detailHistoryPushed = false;
      return stockDetailOpen;
    },
    setStockChartMode: function (mode) {
      setStockChartMode(String(mode || 'kline'));
      return stockChartMode;
    },
    chartView: function () {
      return {
        mode: stockChartMode, count: stockChartCount, back: stockChartBack,
        total: stockChartGeom ? stockChartGeom.total : 0,
        autoCount: stockChartGeom ? stockChartGeom.autoCount : 0,
        slot: stockChartGeom ? stockChartGeom.slot : 0,
        gesture: stockChartTouch ? stockChartTouch.mode + (stockChartTouch.moved ? ':moved' : '') : '',
        cross: stockChartCross ? { idx: stockChartCross.idx, y: stockChartCross.y } : null
      };
    },
    setChartView: function (count, back) {
      stockChartCount = Number(count) || 0;
      stockChartBack = Number(back) || 0;
      renderStockChart();
      return window.__kc50Debug.chartView();
    },
    search: function (kw) {
      el.stockSearchInput.value = String(kw || '');
      searchStocks();
      return true;
    },
    addStock: function (market, code, name) {
      addAndSelectStock({ market: market, code: code, name: name || code });
      return selectedStockKey;
    },
    selectStock: function (key) {
      selectStock(String(key || ''));
      return selectedStockKey;
    },
    removeStock: function (key) {
      removeStock(String(key || ''));
      return selectedStockKey;
    },
    refreshStocks: function () {
      return refreshStocks(true).then(function () {
        renderWatchList();
        renderDetailViews();
        return window.__kc50Debug.stocks();
      });
    }
  };

  init();
})();


