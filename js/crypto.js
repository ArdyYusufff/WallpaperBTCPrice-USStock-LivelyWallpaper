(function (global) {
  'use strict';

  const MT = global.MarketTerminal;
  const binance = 'https://data-api.binance.vision/api/v3';
  const coinbase = 'https://api.exchange.coinbase.com';
  const gecko = 'https://api.coingecko.com/api/v3';
  const granularity = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 };
  const listeners = { quotes: new Set(), status: new Set(), klineTick: new Set() };
  let sources = [];
  let selection;
  let subscribed;
  let socket;
  let connected = false;
  let attempts = 0;
  let mode = 'cached';
  let performanceMode = false;
  let quotes = {};
  const sparklines = {};
  const sparkTimes = {};
  let run;
  let refreshing;
  let pollTimer;
  let reconnectTimer;
  let watchdog;
  let emitTimer;
  let streamTimer;
  let lastEmit = 0;
  let lastCache = 0;
  let subscriptions = [];
  let subscriptionId = 0;

  function on(event, callback) {
    listeners[event].add(callback);
    return () => listeners[event].delete(callback);
  }

  function emit(event, value) {
    listeners[event].forEach((callback) => callback(value));
  }

  function publish() {
    clearTimeout(emitTimer);
    emitTimer = null;
    lastEmit = Date.now();
    emit('quotes', { quotes, sparklines, providerMode: mode });
    emit('status');
  }

  function queuePublish() {
    if (emitTimer) return;
    emitTimer = setTimeout(publish, Math.max(0, (performanceMode ? 1200 : 250) - (Date.now() - lastEmit)));
  }

  function setQuote(symbol, provider, price, changePct, timestamp, status) {
    if (!Number.isFinite(price) || price <= 0) return;
    const fetchedAt = Date.now();
    const sourceTime = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
    const previous = quotes[symbol];
    if (previous?.status === 'LIVE' && previous.timestamp && provider === previous.provider &&
        (!sourceTime || previous.timestamp > sourceTime)) return;
    quotes[symbol] = {
      symbol, provider, price, changePct: Number.isFinite(changePct) ? changePct : null,
      timestamp: sourceTime, fetchedAt,
      status: status !== 'LIVE' && sourceTime && fetchedAt - sourceTime > 300000 ? 'STALE' : status
    };
  }

  function cacheQuotes() {
    lastCache = Date.now();
    MT.Storage.saveCryptoCache(quotes);
  }

  function markOld(status, symbols = sources.map((item) => item.symbol)) {
    for (const symbol of symbols) {
      const quote = quotes[symbol];
      if (quote?.fetchedAt && Date.now() - quote.fetchedAt <= 7 * 86400000) {
        quotes[symbol] = { ...quote, status };
      } else {
        quotes[symbol] = { symbol, status: status === 'OFFLINE' ? status : 'UNAVAILABLE' };
      }
    }
  }

  async function candlesFor(meta, timeframe, provider, signal, limit = 200) {
    if (provider === 'binance') {
      const rows = await MT.Requests.json(provider,
        binance + '/klines?symbol=' + meta.binance + '&interval=' + timeframe + '&limit=' + limit,
        7000, signal, 2);
      return MT.Storage.normalizeCandles(Array.isArray(rows) ? rows.map((r) => ({
        time: Math.floor(Number(r[0]) / 1000), open: Number(r[1]), high: Number(r[2]),
        low: Number(r[3]), close: Number(r[4]), volume: parseFloat(r[5])
      })) : []);
    }
    const rows = await MT.Requests.json(provider,
      coinbase + '/products/' + meta.coinbase + '/candles?granularity=' + granularity[timeframe],
      6500, signal);
    return MT.Storage.normalizeCandles(Array.isArray(rows) ? rows.map((r) => ({
      time: Number(r[0]), low: Number(r[1]), high: Number(r[2]), open: Number(r[3]),
      close: Number(r[4]), volume: parseFloat(r[5])
    })) : []).slice(-limit);
  }

  async function fetchKlines(symbol, timeframe, signal) {
    const meta = MT.Config.getAssetMeta(symbol);
    const providers = [];
    if (meta?.binance && MT.Config.PROVIDER_TIMEFRAMES.binance.includes(timeframe)) providers.push('binance');
    if (meta?.coinbase && granularity[timeframe]) providers.push('coinbase');
    if (MT.Connection.isOnline() && !MT.Connection.isSuspended()) {
      for (const provider of providers) {
        try {
          const candles = await candlesFor(meta, timeframe, provider, signal);
          signal?.throwIfAborted();
          if (!candles.length) continue;
          MT.Storage.saveKlineCache(symbol, timeframe, provider, candles);
          return { candles, provider, status: 'DELAYED' };
        } catch (_) {
          signal?.throwIfAborted();
        }
      }
    }
    const cached = MT.Storage.loadKlineCache(symbol, timeframe, providers);
    if (cached) return { ...cached, status: !MT.Connection.isOnline() ? 'OFFLINE' :
      Date.now() - cached.timestamp > 300000 ? 'STALE' : 'CACHED' };
    return { candles: [], status: MT.Connection.isOnline() ? 'UNAVAILABLE' : 'OFFLINE',
      reason: 'No valid provider history or local cache for this interval. Binance and Coinbase availability can vary by network.' };
  }

  async function refreshSparklines(signal) {
    for (const meta of sources) {
      if (signal.aborted) return;
      const quote = quotes[meta.symbol];
      const provider = quote?.provider;
      if (provider !== 'binance' && provider !== 'coinbase') continue;
      const key = meta.symbol + ':' + provider;
      if (Date.now() - (sparkTimes[key] || 0) < (performanceMode ? 900000 : 300000)) continue;
      try {
        const candles = await candlesFor(meta, '1h', provider, signal, 24);
        if (!signal.aborted && candles.length > 1) {
          sparklines[meta.symbol] = candles.map((candle) => candle.close);
          sparkTimes[key] = Date.now();
        }
      } catch (_) {}
    }
  }

  async function pollQuotes(signal) {
    const missing = new Set(sources.filter((meta) => quotes[meta.symbol]?.status !== 'LIVE').map((meta) => meta.symbol));
    let polledMode = 'cached';
    try {
      const symbols = encodeURIComponent(JSON.stringify(sources.map((meta) => meta.binance)));
      const rows = await MT.Requests.json('binance', binance + '/ticker/24hr?symbols=' + symbols, 6500, signal, 2);
      for (const row of Array.isArray(rows) ? rows : []) {
        const item = sources.find((meta) => meta.binance === row.symbol);
        if (!item || !(Number(row.lastPrice) > 0)) continue;
        if (quotes[item.symbol]?.status !== 'LIVE') {
          setQuote(item.symbol, 'binance', Number(row.lastPrice), parseFloat(row.priceChangePercent), row.closeTime, 'DELAYED');
        }
        missing.delete(item.symbol);
        polledMode = 'binance';
      }
    } catch (_) {}
    for (const item of sources) {
      if (signal.aborted) return;
      if (!missing.has(item.symbol) || !item.coinbase) continue;
      try {
        const data = await MT.Requests.json('coinbase', coinbase + '/products/' + item.coinbase + '/stats', 4500, signal);
        const last = Number(data.last);
        const open = Number(data.open);
        if (!Number.isFinite(last) || last <= 0) continue;
        if (quotes[item.symbol]?.status === 'LIVE') { missing.delete(item.symbol); continue; }
        setQuote(item.symbol, 'coinbase', last, open > 0 ? (last / open - 1) * 100 : null, null, 'DELAYED');
        missing.delete(item.symbol);
        if (polledMode === 'cached') polledMode = 'coinbase';
      } catch (_) {}
    }
    if (signal.aborted) return;
    if (missing.size) {
      const remaining = sources.filter((item) => missing.has(item.symbol));
      try {
        const ids = encodeURIComponent(remaining.map((item) => item.coingecko).join(','));
        const data = await MT.Requests.json('coingecko',
          gecko + '/simple/price?ids=' + ids + '&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true',
          6000, signal);
        for (const item of remaining) {
          const row = data?.[item.coingecko];
          if (!(Number.isFinite(row?.usd) && row.usd > 0)) continue;
          if (quotes[item.symbol]?.status === 'LIVE') { missing.delete(item.symbol); continue; }
          setQuote(item.symbol, 'coingecko', row.usd, row.usd_24h_change, row.last_updated_at * 1000, 'DELAYED');
          missing.delete(item.symbol);
          if (polledMode === 'cached') polledMode = 'coingecko';
        }
      } catch (_) {}
    }
    if (signal.aborted) return;
    if (!connected) mode = polledMode;
    markOld('STALE', [...missing].filter((symbol) => quotes[symbol]?.status !== 'LIVE'));
    cacheQuotes();
    publish();
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    if (run && !run.signal.aborted) {
      pollTimer = setTimeout(refreshNow, connected ? 300000 : performanceMode ? 45000 : 25000);
    }
  }

  function refreshNow() {
    if (!run || run.signal.aborted) return Promise.resolve();
    if (refreshing) return refreshing;
    const { signal } = run;
    clearTimeout(pollTimer);
    refreshing = (async () => {
      if (!connected || sources.some((item) => quotes[item.symbol]?.status !== 'LIVE')) {
        await pollQuotes(signal);
      }
      await refreshSparklines(signal);
      if (!signal.aborted) publish();
    })().finally(() => {
      if (signal.aborted) return;
      refreshing = null;
      schedulePoll();
    });
    return refreshing;
  }

  function changeSubscription() {
    if (!connected || !socket) return;
    const next = selection?.stream;
    if (next === subscribed) return;
    if (subscribed) socket.send(JSON.stringify({ method: 'UNSUBSCRIBE', params: [subscribed], id: ++subscriptionId }));
    if (next) socket.send(JSON.stringify({ method: 'SUBSCRIBE', params: [next], id: ++subscriptionId }));
    subscribed = next;
  }

  function clearSocket() {
    clearTimeout(watchdog);
    clearTimeout(streamTimer);
    const old = socket;
    socket = null;
    connected = false;
    subscribed = null;
    if (old) {
      old.onopen = old.onclose = old.onerror = old.onmessage = null;
      old.close();
    }
  }

  function retry() {
    if (!run || run.signal.aborted) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, Math.min(120000, 2000 * 2 ** Math.min(attempts++, 6)) +
      Math.floor(Math.random() * 500));
  }

  function connect() {
    if (!run || run.signal.aborted || socket || !sources.length) return;
    const streams = sources.map((meta) => meta.binance.toLowerCase() + '@ticker');
    try {
      socket = new WebSocket('wss://data-stream.binance.vision/stream?streams=' + streams.join('/'));
    } catch (_) {
      retry();
      return;
    }
    const current = socket;
    function lost() {
      if (current !== socket) return;
      clearSocket();
      markOld('STALE', sources.filter((item) => quotes[item.symbol]?.status === 'LIVE').map((item) => item.symbol));
      publish();
      refreshNow();
      retry();
    }
    function watch() {
      clearTimeout(watchdog);
      watchdog = setTimeout(lost, connected ? 40000 : 12000);
    }
    watch();
    current.onclose = current.onerror = lost;
    current.onopen = watch;
    current.onmessage = (event) => {
      if (current !== socket) return;
      let message;
      try { message = JSON.parse(event.data); } catch (_) { return; }
      const data = message.data;
      if (data?.e === '24hrTicker') {
        const item = sources.find((meta) => meta.binance === data.s);
        if (!item || !Number.isFinite(data.E) || Math.abs(Date.now() - data.E) > 40000 ||
            !(Number(data.c) > 0)) return;
        const first = !connected;
        connected = true;
        mode = 'binance';
        attempts = 0;
        watch();
        if (first) changeSubscription();
        setQuote(item.symbol, 'binance', Number(data.c), parseFloat(data.P), data.E, 'LIVE');
        for (const meta of sources) {
          const quote = quotes[meta.symbol];
          if (quote?.status === 'LIVE' && Date.now() - quote.fetchedAt > 40000) markOld('STALE', [meta.symbol]);
        }
        if (Date.now() - lastCache > 60000) cacheQuotes();
        queuePublish();
      } else if (data?.e === 'kline' && connected && selection && message.stream === selection.stream) {
        const k = data.k;
        if (k?.i !== selection.timeframe) return;
        const [candle] = MT.Storage.normalizeCandles([{
          time: Math.floor(k.t / 1000), open: Number(k.o), high: Number(k.h),
          low: Number(k.l), close: Number(k.c), volume: parseFloat(k.v)
        }]);
        if (candle) emit('klineTick', { ...selection, candle });
      }
    };
  }

  function setChartStream(symbol, timeframe) {
    const meta = MT.Config.getAssetMeta(symbol);
    selection = meta?.binance ? { symbol, timeframe, stream: meta.binance.toLowerCase() + '@kline_' + timeframe } : null;
    clearTimeout(streamTimer);
    if (connected) streamTimer = setTimeout(changeSubscription, 350);
  }

  function stop() {
    run?.abort();
    run = null;
    selection = null;
    refreshing = null;
    clearTimeout(pollTimer);
    clearTimeout(reconnectTimer);
    clearTimeout(emitTimer);
    emitTimer = null;
    clearSocket();
    cacheQuotes();
  }

  function start(restart = false) {
    if (!MT.Connection.isOnline() || MT.Connection.isSuspended()) return;
    if (run && !restart) return;
    if (run) stop();
    run = new AbortController();
    markOld('STALE', sources.filter((item) => quotes[item.symbol]?.status === 'LIVE').map((item) => item.symbol));
    connect();
    refreshNow();
  }

  function setActiveSymbols(symbols) {
    sources = symbols.map(MT.Config.getAssetMeta).filter((item) => item?.assetClass === 'crypto');
    if (run) start(true);
  }

  function init(prefs) {
    if (subscriptions.length) return;
    setActiveSymbols(prefs.cryptoSymbols);
    performanceMode = Boolean(prefs.performanceMode);
    quotes = MT.Storage.loadCryptoCache();
    markOld(MT.Connection.isOnline() ? 'CACHED' : 'OFFLINE');
    publish();
    subscriptions = [
      MT.Connection.on('offline', () => { stop(); markOld('OFFLINE'); publish(); }),
      MT.Connection.on('pauseChange', (paused) => { if (paused) stop(); }),
      MT.Connection.on('resume', ({ reason }) => start(reason === 'system_wake'))
    ];
    start();
  }

  function destroy() {
    stop();
    subscriptions.forEach((unsubscribe) => unsubscribe());
    subscriptions = [];
    Object.values(listeners).forEach((group) => group.clear());
  }

  MT.Crypto = {
    init, destroy, on, setActiveSymbols, setChartStream, refreshNow, fetchKlines,
    setPerformanceMode: (enabled) => { performanceMode = Boolean(enabled); },
    getActiveProviderForChart: () => 'binance',
    getQuote: (symbol) => quotes[symbol] || null,
    isWsConnected: () => connected,
    getProviderMode: () => mode
  };
})(window);
