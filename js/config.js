(function (global) {
  'use strict';

  const MT = (global.MarketTerminal = global.MarketTerminal || {});

  const CRYPTO_CATALOG = [
    { symbol: 'BTC', name: 'Bitcoin', binance: 'BTCUSDT', coinbase: 'BTC-USD', coingecko: 'bitcoin' },
    { symbol: 'ETH', name: 'Ethereum', binance: 'ETHUSDT', coinbase: 'ETH-USD', coingecko: 'ethereum' },
    { symbol: 'SOL', name: 'Solana', binance: 'SOLUSDT', coinbase: 'SOL-USD', coingecko: 'solana' },
    { symbol: 'BNB', name: 'BNB', binance: 'BNBUSDT', coinbase: null, coingecko: 'binancecoin' },
    { symbol: 'XRP', name: 'XRP', binance: 'XRPUSDT', coinbase: 'XRP-USD', coingecko: 'ripple' },
    { symbol: 'ADA', name: 'Cardano', binance: 'ADAUSDT', coinbase: 'ADA-USD', coingecko: 'cardano' },
    { symbol: 'DOGE', name: 'Dogecoin', binance: 'DOGEUSDT', coinbase: 'DOGE-USD', coingecko: 'dogecoin' }
  ];

  const STOCK_CATALOG = [
    { symbol: 'NVDA', name: 'NVIDIA Corp.', type: 'stock' },
    { symbol: 'AAPL', name: 'Apple Inc.', type: 'stock' },
    { symbol: 'MSFT', name: 'Microsoft Corp.', type: 'stock' },
    { symbol: 'TSLA', name: 'Tesla Inc.', type: 'stock' },
    { symbol: 'AMZN', name: 'Amazon.com Inc.', type: 'stock' },
    { symbol: 'GOOGL', name: 'Alphabet Inc.', type: 'stock' },
    { symbol: 'META', name: 'Meta Platforms', type: 'stock' },
    { symbol: 'AMD', name: 'AMD Inc.', type: 'stock' }
  ];

  const INDEX_CATALOG = [
    { symbol: 'SPX', yahoo: '^GSPC', twelveData: 'SPX', name: 'S&P 500', type: 'index' },
    { symbol: 'IXIC', yahoo: '^IXIC', twelveData: 'IXIC', name: 'NASDAQ Composite', type: 'index' },
    { symbol: 'DJI', yahoo: '^DJI', twelveData: 'DJI', name: 'Dow Jones Industrial', type: 'index' }
  ];

  const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];

  const PROVIDER_TIMEFRAMES = {
    binance: ['1m', '5m', '15m', '1h', '4h', '1d', '1w'],
    coinbase: ['1m', '5m', '15m', '1h', '1d'],
    coingecko: [],
    twelvedata: ['1m', '5m', '15m', '1h', '4h', '1d', '1w'],
    finnhub: [],
    alphavantage: ['1d', '1w']
  };

  const SAFE_AREA_PRESETS = {
    minimal: { top: '12px', right: '12px', bottom: '12px', left: '12px' },
    left: { top: '14px', right: '16px', bottom: '14px', left: '96px' },
    topleft: { top: '56px', right: '16px', bottom: '14px', left: '96px' },
    wide: { top: '20px', right: '128px', bottom: '20px', left: '128px' }
  };

  const DEFAULT_PREFERENCES = {
    bgColor: '#050608',
    accentColor: '#2F81F7',
    fontScale: 1,
    widgetOpacity: 0.95,
    safeAreaMode: 'left',
    showChart: true,
    showStocks: true,
    showClock: true,
    performanceMode: false,
    defaultAsset: 'BTC',
    defaultTimeframe: '1h',
    cryptoSymbols: ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE'],
    stockSymbols: ['NVDA', 'AAPL', 'MSFT', 'TSLA', 'AMZN', 'GOOGL', 'META', 'AMD'],
    stockProvider: 'finnhub',
    stockApiKey: '',
    twelveDataApiKey: '',
    refreshIntervalSec: 60
  };

  function getAssetMeta(symbol) {
    const upper = String(symbol || '').toUpperCase();
    const crypto = CRYPTO_CATALOG.find((c) => c.symbol === upper);
    if (crypto) return { ...crypto, assetClass: 'crypto' };
    const stock = STOCK_CATALOG.find((s) => s.symbol === upper);
    if (stock) return { ...stock, assetClass: 'stock' };
    const idx = INDEX_CATALOG.find((i) => i.symbol === upper);
    if (idx) return { ...idx, assetClass: 'index' };
    return null;
  }

  function formatPrice(val, isIndex) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return '--';
    const prefix = isIndex ? '' : '$';
    const abs = Math.abs(val);
    let decimals = 2;
    if (abs < 0.01) decimals = 6;
    else if (abs < 1) decimals = 4;
    else if (abs < 10) decimals = 3;
    return (
      prefix +
      val.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
      })
    );
  }

  function formatChange(pct) {
    if (typeof pct !== 'number' || !Number.isFinite(pct)) return '--';
    const sign = pct > 0 ? '+' : '';
    return `${sign}${pct.toFixed(2)}%`;
  }

  function formatVolume(vol) {
    if (typeof vol !== 'number' || !Number.isFinite(vol)) return '--';
    if (vol >= 1e9) return (vol / 1e9).toFixed(2) + 'B';
    if (vol >= 1e6) return (vol / 1e6).toFixed(2) + 'M';
    if (vol >= 1e3) return (vol / 1e3).toFixed(2) + 'K';
    return vol.toFixed(2);
  }

  function formatTimestamp(ms) {
    if (!ms || !Number.isFinite(ms)) return '--:--:--';
    const d = new Date(ms);
    return d.toLocaleTimeString('en-GB', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function formatShortTime(ms) {
    if (!ms || !Number.isFinite(ms)) return '--:--';
    const d = new Date(ms);
    return d.toLocaleTimeString('en-GB', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  MT.Config = {
    CRYPTO_CATALOG,
    STOCK_CATALOG,
    INDEX_CATALOG,
    TIMEFRAMES,
    PROVIDER_TIMEFRAMES,
    SAFE_AREA_PRESETS,
    DEFAULT_PREFERENCES,
    getAssetMeta,
    formatPrice,
    formatChange,
    formatVolume,
    formatTimestamp,
    formatShortTime
  };
})(window);
