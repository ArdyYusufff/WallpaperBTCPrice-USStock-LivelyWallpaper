(function (global) {
  'use strict';

  const MT = (global.MarketTerminal = global.MarketTerminal || {});
  const memoryFallback = Object.create(null);

  const KEYS = {
    PREFS: 'mt_preferences_v1',
    CRYPTO_QUOTES: 'mt_cache_crypto_quotes_v1',
    STOCK_QUOTES: 'mt_cache_stock_quotes_v1',
    KLINES_PREFIX: 'mt_cache_klines_v2_'
  };

  function safeGet(key) {
    try {
      const raw = global.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : memoryFallback[key] || null;
    } catch (_) {
      return memoryFallback[key] || null;
    }
  }

  function safeSet(key, value) {
    memoryFallback[key] = value;
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function safeRemove(key) {
    delete memoryFallback[key];
    try {
      global.localStorage.removeItem(key);
    } catch (_) {}
  }

  function loadPreferences() {
    const saved = safeGet(KEYS.PREFS);
    const defaults = MT.Config.DEFAULT_PREFERENCES;
    if (!saved || typeof saved !== 'object') {
      return { ...defaults };
    }
    return {
      ...defaults,
      ...saved,
      cryptoSymbols: Array.isArray(saved.cryptoSymbols) && saved.cryptoSymbols.length
        ? saved.cryptoSymbols
        : [...defaults.cryptoSymbols],
      stockSymbols: Array.isArray(saved.stockSymbols) && saved.stockSymbols.length
        ? saved.stockSymbols
        : [...defaults.stockSymbols]
    };
  }

  function savePreferences(prefs) {
    return safeSet(KEYS.PREFS, prefs);
  }

  function resetPreferences() {
    safeRemove(KEYS.PREFS);
    return { ...MT.Config.DEFAULT_PREFERENCES };
  }

  function saveCryptoCache(quotesMap) {
    safeSet(KEYS.CRYPTO_QUOTES, {
      savedAt: Date.now(),
      data: quotesMap
    });
  }

  function loadCryptoCache() {
    const entry = safeGet(KEYS.CRYPTO_QUOTES);
    return validateQuotes(entry);
  }

  function saveStockCache(quotesMap) {
    safeSet(KEYS.STOCK_QUOTES, {
      savedAt: Date.now(),
      data: quotesMap
    });
  }

  function loadStockCache() {
    const entry = safeGet(KEYS.STOCK_QUOTES);
    return validateQuotes(entry);
  }

  const maxQuoteAge = 7 * 86400000;
  const maxHistoryAge = 14 * 86400000;
  const historyIndex = KEYS.KLINES_PREFIX + 'index';

  function isRecent(timestamp, maxAge) {
    return Number.isFinite(timestamp) && timestamp > 0 &&
      timestamp <= Date.now() + 60000 && Date.now() - timestamp <= maxAge;
  }

  function validateQuotes(entry) {
    if (!isRecent(entry?.savedAt, maxQuoteAge)) return {};
    const result = {};
    for (const [symbol, quote] of Object.entries(entry.data || {})) {
      const observed = quote?.fetchedAt ?? quote?.timestamp;
      if (!MT.Config.getAssetMeta(symbol) || quote?.symbol !== symbol ||
          !Number.isFinite(quote.price) || quote.price <= 0 ||
          !isRecent(observed, maxQuoteAge) ||
          !Object.hasOwn(MT.Config.PROVIDER_TIMEFRAMES, quote.provider)) continue;
      result[symbol] = { ...quote, fetchedAt: observed };
    }
    return result;
  }

  function normalizeCandles(rows) {
    const candles = new Map();
    for (const candle of Array.isArray(rows) ? rows : []) {
      if (!candle || !Number.isInteger(candle.time) || candle.time <= 0 ||
          ![candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) ||
          candle.low <= 0 || candle.high < Math.max(candle.open, candle.close) ||
          candle.low > Math.min(candle.open, candle.close)) continue;
      const volume = Number.isFinite(candle.volume) && candle.volume >= 0 ? candle.volume : null;
      candles.set(candle.time, { ...candle, volume });
    }
    return [...candles.values()].sort((a, b) => a.time - b.time).slice(-240);
  }

  function historyKey(symbol, timeframe, provider) {
    return KEYS.KLINES_PREFIX + [symbol, timeframe, provider].join('_');
  }

  function saveKlineCache(symbol, timeframe, provider, rows) {
    const candles = normalizeCandles(rows);
    if (!candles.length) return;
    const key = historyKey(symbol, timeframe, provider);
    const saved = safeGet(historyIndex);
    const index = Array.isArray(saved) ? saved.filter((item) => typeof item === 'string' &&
      item.startsWith(KEYS.KLINES_PREFIX) && item !== key && item !== historyIndex) : [];
    index.push(key);
    for (const expired of index.splice(0, Math.max(0, index.length - 32))) safeRemove(expired);
    safeSet(key, { symbol, timeframe, provider, candles, timestamp: Date.now() });
    safeSet(historyIndex, index);
  }

  function loadKlineCache(symbol, timeframe, providers) {
    const latest = providers.map((provider) => {
      const key = historyKey(symbol, timeframe, provider);
      const entry = safeGet(key);
      if (entry?.symbol === symbol && entry.timeframe === timeframe && entry.provider === provider &&
          isRecent(entry.timestamp, maxHistoryAge)) return entry;
      if (entry) safeRemove(key);
      return null;
    }).filter(Boolean).sort((a, b) => b.timestamp - a.timestamp)[0];
    if (!latest) return null;
    const candles = normalizeCandles(latest.candles);
    return candles.length ? { ...latest, candles } : null;
  }

  MT.Storage = {
    loadPreferences, savePreferences, resetPreferences,
    saveCryptoCache, loadCryptoCache, saveStockCache, loadStockCache,
    saveKlineCache, loadKlineCache, normalizeCandles
  };
})(window);
