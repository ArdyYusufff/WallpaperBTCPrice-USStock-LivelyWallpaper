(function (global) {
  'use strict';

  const MT = global.MarketTerminal;
  const roots = {
    finnhub: 'https://finnhub.io/api/v1',
    twelvedata: 'https://api.twelvedata.com',
    alphavantage: 'https://www.alphavantage.co/query'
  };
  const intervals = { '1m': '1min', '5m': '5min', '15m': '15min', '1h': '1h', '4h': '4h', '1d': '1day', '1w': '1week' };
  const listeners = { quotes: new Set(), status: new Set() };
  let config;
  let quotes = {};
  let cycle;
  let pending;
  let timer;
  let cursor = 0;
  let subscriptions = [];

  function on(event, callback) {
    listeners[event].add(callback);
    return () => listeners[event].delete(callback);
  }

  function twelveKey() {
    return config?.twelveKey || (config?.provider === 'twelvedata' ? config.key : '');
  }

  function hasAnyKey() {
    return Boolean(config?.key || twelveKey());
  }

  function publish(error = '') {
    const configured = hasAnyKey();
    listeners.quotes.forEach((callback) => callback({ quotes, configured, lastProviderError: error }));
    listeners.status.forEach((callback) => callback({ configured, provider: config?.provider, error }));
  }

  function quoteProviders(symbol) {
    if (MT.Config.getAssetMeta(symbol)?.assetClass === 'index') return twelveKey() ? ['twelvedata'] : [];
    if (config?.provider === 'finnhub' && config.key) return ['finnhub'];
    if (config?.provider === 'alphavantage' && config.key) return ['alphavantage'];
    return twelveKey() ? ['twelvedata'] : [];
  }

  function visibleQuotes() {
    const symbols = [...config.symbols, ...MT.Config.INDEX_CATALOG.map((item) => item.symbol)];
    for (const symbol of Object.keys(quotes)) {
      if (!symbols.includes(symbol) || !quoteProviders(symbol).includes(quotes[symbol].provider)) delete quotes[symbol];
    }
    return symbols;
  }

  function setQuote(symbol, provider, price, changePct, timestamp, marketDate = null) {
    if (!Number.isFinite(price) || price <= 0) return false;
    quotes[symbol] = {
      symbol, provider, price, changePct: Number.isFinite(changePct) ? changePct : null,
      timestamp: Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null,
      marketDate, fetchedAt: Date.now(), status: 'DELAYED'
    };
    return true;
  }

  function markOld(symbol, status) {
    if (quotes[symbol] && Date.now() - quotes[symbol].fetchedAt <= 7 * 86400000) {
      quotes[symbol] = { ...quotes[symbol], status };
    } else {
      delete quotes[symbol];
    }
  }

  function request(provider, endpoint, parameters, signal, cost = 1) {
    const key = provider === 'twelvedata' ? twelveKey() : config.key;
    const query = new URLSearchParams({ ...parameters, [provider === 'finnhub' ? 'token' : 'apikey']: key });
    return MT.Requests.json(provider, roots[provider] + endpoint + '?' + query, 8000, signal, cost);
  }

  async function pollQuotes(signal) {
    const all = visibleQuotes();
    const selected = new Map();
    for (const symbol of all) {
      const [provider] = quoteProviders(symbol);
      if (!provider) continue;
      if (!selected.has(provider)) selected.set(provider, []);
      selected.get(provider).push(symbol);
    }
    let limited = false;
    const quoteAge = MT.MarketSession.getUsMarketSession().isTradingHours ? 180000 : 1800000;
    for (const [provider, symbols] of selected) {
      if (signal.aborted) return;
      const count = provider === 'twelvedata' ? Math.min(4, symbols.length) :
        provider === 'alphavantage' ? 1 : symbols.length;
      const batch = Array.from({ length: count }, (_, index) => symbols[(cursor + index) % symbols.length]);
      if (provider === 'twelvedata') {
        try {
          const data = await request(provider, '/quote', { symbol: batch.join(',') }, signal, count);
          signal.throwIfAborted();
          for (const symbol of batch) {
            const row = data?.symbol === symbol ? data : data?.[symbol];
            if (!setQuote(symbol, provider, parseFloat(row?.close), parseFloat(row?.percent_change),
              Number(row?.timestamp) * 1000)) markOld(symbol, 'STALE');
          }
        } catch (error) {
          if (signal.aborted) return;
          limited ||= error.status === 429;
          if (error.status !== 429) batch.forEach((symbol) => markOld(symbol, 'STALE'));
        }
        continue;
      }
      for (const symbol of batch) {
        if (signal.aborted) return;
        try {
          if (provider === 'finnhub') {
            const row = await request(provider, '/quote', { symbol }, signal);
            signal.throwIfAborted();
            if (!setQuote(symbol, provider, row.c, row.dp, row.t * 1000)) markOld(symbol, 'STALE');
          } else {
            const data = await request(provider, '', { function: 'GLOBAL_QUOTE', symbol }, signal);
            signal.throwIfAborted();
            const row = data?.['Global Quote'];
            if (!setQuote(symbol, provider, parseFloat(row?.['05. price']), parseFloat(row?.['10. change percent']),
              null, row?.['07. latest trading day'])) markOld(symbol, 'STALE');
          }
        } catch (error) {
          if (signal.aborted) return;
          if (error.status === 429) { limited = true; break; }
          markOld(symbol, 'STALE');
        }
      }
    }
    if (signal.aborted) return;
    // A one-symbol step covers all symbols even when the batch size divides the list length.
    cursor = (cursor + 1) % 27720;
    for (const symbol of all) {
      if (Date.now() - quotes[symbol]?.fetchedAt > quoteAge) markOld(symbol, 'STALE');
    }
    MT.Storage.saveStockCache(quotes);
    publish(limited ? 'Provider rate limit' : '');
  }

  function delay() {
    const regular = MT.MarketSession.getUsMarketSession().isTradingHours;
    const minimum = config.provider === 'alphavantage' ? 3600 : config.provider === 'twelvedata' ? 300 : 60;
    return 1000 * Math.max(minimum, config.interval, config.performance ? 120 : 0, regular ? 0 : 1800);
  }

  function refreshNow() {
    if (!cycle || cycle.signal.aborted) return Promise.resolve();
    if (pending) return pending;
    clearTimeout(timer);
    const { signal } = cycle;
    pending = pollQuotes(signal).finally(() => {
      if (!signal.aborted) {
        pending = null;
        timer = setTimeout(refreshNow, delay());
      }
    });
    return pending;
  }

  function cancel() {
    cycle?.abort();
    cycle = null;
    pending = null;
    clearTimeout(timer);
  }

  function start(restart = false) {
    if (!config?.visible || !hasAnyKey() || !MT.Connection.isOnline() || MT.Connection.isSuspended()) return;
    if (cycle && !restart) return;
    if (cycle) cancel();
    cycle = new AbortController();
    refreshNow();
  }

  function applyConfig(prefs) {
    const next = {
      provider: prefs.stockProvider, key: String(prefs.stockApiKey || '').trim(),
      twelveKey: String(prefs.twelveDataApiKey || '').trim(), symbols: [...prefs.stockSymbols],
      interval: Number(prefs.refreshIntervalSec) || 60, performance: prefs.performanceMode,
      visible: prefs.showStocks
    };
    if (JSON.stringify(config) === JSON.stringify(next) && cycle) return;
    cancel();
    config = next;
    visibleQuotes();
    publish();
    start();
  }

  function getActiveChartProvider() {
    if (twelveKey()) return 'twelvedata';
    return config?.provider === 'alphavantage' && config.key ? 'alphavantage' : 'finnhub';
  }

  function barTime(value, daily) {
    if (typeof value !== 'string') return NaN;
    if (daily) return Date.parse(value.slice(0, 10) + 'T00:00:00Z') / 1000;
    return Date.parse(value.replace(' ', 'T') + 'Z') / 1000;
  }

  async function fetchKlines(symbol, timeframe, signal) {
    const meta = MT.Config.getAssetMeta(symbol);
    const daily = timeframe === '1d' || timeframe === '1w';
    const providers = [];
    if (meta && twelveKey() && intervals[timeframe]) providers.push('twelvedata');
    if (meta?.assetClass === 'stock' && config.provider === 'alphavantage' && config.key && daily) providers.push('alphavantage');
    if (MT.Connection.isOnline() && !MT.Connection.isSuspended()) {
      for (const provider of providers) {
        try {
          let rows;
          if (provider === 'twelvedata') {
            const params = { symbol: meta.twelveData || symbol, interval: intervals[timeframe], outputsize: 160 };
            if (!daily) params.timezone = 'UTC';
            const data = await request(provider, '/time_series', params, signal);
            rows = Array.isArray(data?.values) ? data.values.map((row) => ({
              time: barTime(row.datetime, daily), open: parseFloat(row.open), close: parseFloat(row.close),
              high: parseFloat(row.high), low: parseFloat(row.low), volume: parseFloat(row.volume)
            })) : [];
          } else {
            const weekly = timeframe === '1w';
            const data = await request(provider, '', { symbol, function: weekly ? 'TIME_SERIES_WEEKLY' : 'TIME_SERIES_DAILY' }, signal);
            const series = data?.[weekly ? 'Weekly Time Series' : 'Time Series (Daily)'] || {};
            rows = Object.entries(series).map(([date, row]) => ({
              time: barTime(date, true), open: parseFloat(row['1. open']), close: parseFloat(row['4. close']),
              high: parseFloat(row['2. high']), low: parseFloat(row['3. low']), volume: parseFloat(row['5. volume'])
            }));
          }
          signal?.throwIfAborted();
          const candles = MT.Storage.normalizeCandles(rows);
          if (!candles.length) continue;
          MT.Storage.saveKlineCache(symbol, timeframe, provider, candles);
          return { candles, provider, status: 'DELAYED' };
        } catch (_) { signal?.throwIfAborted(); }
      }
    }
    const cached = MT.Storage.loadKlineCache(symbol, timeframe, providers);
    if (cached) return { ...cached, status: !MT.Connection.isOnline() ? 'OFFLINE' :
      Date.now() - cached.timestamp > 1800000 ? 'STALE' : 'CACHED' };
    return { candles: [], status: MT.Connection.isOnline() ? 'UNAVAILABLE' : 'OFFLINE',
      reason: providers.length ? 'No valid history for this instrument and interval. Check provider access or try again later.' :
        'Configure a provider key with historical access for this instrument and interval.' };
  }

  function init(prefs) {
    if (subscriptions.length) return;
    quotes = MT.Storage.loadStockCache();
    for (const symbol of Object.keys(quotes)) markOld(symbol, MT.Connection.isOnline() ? 'CACHED' : 'OFFLINE');
    subscriptions = [
      MT.Connection.on('offline', () => {
        cancel();
        Object.keys(quotes).forEach((symbol) => markOld(symbol, 'OFFLINE'));
        publish();
      }),
      MT.Connection.on('pauseChange', (paused) => { if (paused) cancel(); }),
      MT.Connection.on('resume', ({ reason }) => start(reason === 'system_wake'))
    ];
    applyConfig(prefs);
  }

  function destroy() {
    cancel();
    subscriptions.forEach((unsubscribe) => unsubscribe());
    subscriptions = [];
    Object.values(listeners).forEach((group) => group.clear());
  }

  MT.Stocks = {
    init, destroy, cancel, on, applyConfig, refreshNow, fetchKlines, getActiveChartProvider, hasAnyKey,
    getQuote: (symbol) => quotes[symbol] || null
  };
})(window);
