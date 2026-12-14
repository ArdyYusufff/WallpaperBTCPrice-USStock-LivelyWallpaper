(function (global) {
  'use strict';

  const MT = (global.MarketTerminal = global.MarketTerminal || {});

  const FONT_SCALE_ITEMS = [0.9, 1, 1.12, 1.25];
  const SAFE_AREA_ITEMS = ['minimal', 'left', 'topleft', 'wide'];
  const DEFAULT_ASSET_ITEMS = [
    'BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE',
    'NVDA', 'AAPL', 'MSFT', 'TSLA', 'AMZN', 'GOOGL', 'META', 'AMD'
  ];
  const TIMEFRAME_ITEMS = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];
  const PROVIDER_ITEMS = ['finnhub', 'twelvedata', 'alphavantage'];

  let onPropertyPatch = null;
  let onResetRequest = null;
  const initialProperties = new Map();

  function parseSymbolList(raw, validCatalog) {
    const allowed = new Set(validCatalog.map((item) => item.symbol));
    const parsed = String(raw || '')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => allowed.has(s));
    return parsed.length > 0 ? Array.from(new Set(parsed)) : null;
  }

  function handleProperty(name, val) {
    if (!onPropertyPatch) return;
    switch (name) {
      case 'bgColor':
        if (typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val)) {
          onPropertyPatch({ bgColor: val });
        }
        break;
      case 'accentColor':
        if (typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val)) {
          onPropertyPatch({ accentColor: val });
        }
        break;
      case 'fontScale':
        if (typeof val === 'number' && FONT_SCALE_ITEMS[val] !== undefined) {
          onPropertyPatch({ fontScale: FONT_SCALE_ITEMS[val] });
        }
        break;
      case 'widgetOpacity':
        if (typeof val === 'number' && val >= 0.3 && val <= 1) {
          onPropertyPatch({ widgetOpacity: val });
        }
        break;
      case 'safeAreaMode':
        if (typeof val === 'number' && SAFE_AREA_ITEMS[val]) {
          onPropertyPatch({ safeAreaMode: SAFE_AREA_ITEMS[val] });
        }
        break;
      case 'showChart':
        onPropertyPatch({ showChart: Boolean(val) });
        break;
      case 'showStocks':
        onPropertyPatch({ showStocks: Boolean(val) });
        break;
      case 'showClock':
        onPropertyPatch({ showClock: Boolean(val) });
        break;
      case 'defaultAsset':
        if (typeof val === 'number' && DEFAULT_ASSET_ITEMS[val]) {
          onPropertyPatch({ defaultAsset: DEFAULT_ASSET_ITEMS[val] }, true);
        }
        break;
      case 'defaultTimeframe':
        if (typeof val === 'number' && TIMEFRAME_ITEMS[val]) {
          onPropertyPatch({ defaultTimeframe: TIMEFRAME_ITEMS[val] }, true);
        }
        break;
      case 'cryptoSymbols': {
        const list = parseSymbolList(val, MT.Config.CRYPTO_CATALOG);
        if (list) onPropertyPatch({ cryptoSymbols: list });
        break;
      }
      case 'stockSymbols': {
        const list = parseSymbolList(val, MT.Config.STOCK_CATALOG);
        if (list) onPropertyPatch({ stockSymbols: list });
        break;
      }
      case 'stockProvider':
        if (typeof val === 'number' && PROVIDER_ITEMS[val]) {
          onPropertyPatch({ stockProvider: PROVIDER_ITEMS[val] });
        }
        break;
      case 'stockApiKey':
        if (typeof val === 'string') {
          onPropertyPatch({ stockApiKey: val.trim() });
        }
        break;
      case 'twelveDataApiKey':
        if (typeof val === 'string') {
          onPropertyPatch({ twelveDataApiKey: val.trim() });
        }
        break;
      case 'refreshIntervalSec':
        if (typeof val === 'number' && val >= 15) {
          onPropertyPatch({ refreshIntervalSec: val });
        }
        break;
      case 'performanceMode':
        onPropertyPatch({ performanceMode: Boolean(val) });
        break;
      case 'btnReset':
        if (onResetRequest) onResetRequest();
        break;
      default:
        break;
    }
  }

  function init(patchCb, resetCb) {
    onPropertyPatch = patchCb;
    onResetRequest = resetCb;
    initialProperties.forEach((value, name) => handleProperty(name, value));
    initialProperties.clear();
  }

  global.livelyPropertyListener = function (name, val) {
    if (onPropertyPatch) handleProperty(name, val);
    else initialProperties.set(name, val);
  };

  global.livelyWallpaperPlaybackChanged = function (data) {
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (_) { return; }
    }
    const paused = data?.IsPaused ?? data?.isPaused;
    if (typeof paused === 'boolean') MT.Connection.setLivelyPaused(paused);
  };

  MT.Lively = { init };
})(window);
