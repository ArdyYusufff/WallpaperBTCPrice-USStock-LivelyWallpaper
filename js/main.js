(function (global) {
  'use strict';

  const MT = (global.MarketTerminal = global.MarketTerminal || {});

  let prefs = null;
  let activeSymbol = 'BTC';
  let activeTimeframe = '1h';
  let lastSuccessfulUpdateMs = 0;

  const dom = {};
  const cryptoRowRefs = new Map();
  const stockRowRefs = new Map();
  const indexRowRefs = new Map();

  let historyRequest;
  let historyKey;
  let historyTimer;
  let chartStatus;
  let chartProvider;
  let settingsTimer;
  let initialized = false;

  function cancelHistory() {
    clearTimeout(historyTimer);
    chartStatus = null;
    historyKey = null;
    historyRequest?.abort();
    historyRequest = null;
    chartProvider = null;
  }

  function cacheDom() {
    dom.shell = document.getElementById('terminalShell');
    dom.workspace = document.getElementById('terminalWorkspace');
    dom.headerDate = document.getElementById('headerDate');
    dom.connectionDot = document.getElementById('connectionDot');
    dom.connectionLabel = document.getElementById('connectionLabel');
    dom.lastUpdateText = document.getElementById('lastUpdateText');
    dom.globalMarketSummary = document.getElementById('globalMarketSummary');

    dom.cryptoProviderLabel = document.getElementById('cryptoProviderLabel');
    dom.cryptoWatchlist = document.getElementById('cryptoWatchlist');

    dom.chartSymbol = document.getElementById('chartSymbol');
    dom.chartName = document.getElementById('chartName');
    dom.chartLivePrice = document.getElementById('chartLivePrice');
    dom.chartLiveChange = document.getElementById('chartLiveChange');
    dom.timeframeBar = document.getElementById('timeframeBar');
    dom.ohlcvOpen = document.getElementById('ohlcvOpen');
    dom.ohlcvHigh = document.getElementById('ohlcvHigh');
    dom.ohlcvLow = document.getElementById('ohlcvLow');
    dom.ohlcvClose = document.getElementById('ohlcvClose');
    dom.ohlcvVol = document.getElementById('ohlcvVol');
    dom.chartSourceMeta = document.getElementById('chartSourceMeta');
    dom.chartContainer = document.getElementById('chartContainer');
    dom.chartOverlay = document.getElementById('chartOverlay');
    dom.chartOverlayTitle = document.getElementById('chartOverlayTitle');
    dom.chartOverlayDesc = document.getElementById('chartOverlayDesc');
    dom.chartOverlayAction = document.getElementById('chartOverlayAction');

    dom.stockProviderLabel = document.getElementById('stockProviderLabel');
    dom.stockConfigBanner = document.getElementById('stockConfigBanner');
    dom.btnBannerConfigure = document.getElementById('btnBannerConfigure');
    dom.stockWatchlist = document.getElementById('stockWatchlist');
    dom.indicesStatusMeta = document.getElementById('indicesStatusMeta');
    dom.indicesList = document.getElementById('indicesList');

    dom.clockJakarta = document.getElementById('clockJakarta');
    dom.clockNewYork = document.getElementById('clockNewYork');
    dom.clockLondon = document.getElementById('clockLondon');
    dom.clockTokyo = document.getElementById('clockTokyo');
    dom.footerUsSession = document.getElementById('footerUsSession');
    dom.footerCryptoSession = document.getElementById('footerCryptoSession');
    dom.footerNetStatus = document.getElementById('footerNetStatus');
    dom.footerProviderStatus = document.getElementById('footerProviderStatus');

    dom.btnRefreshNow = document.getElementById('btnRefreshNow');
    dom.btnOpenSettings = document.getElementById('btnOpenSettings');
    dom.settingsBackdrop = document.getElementById('settingsBackdrop');
    dom.btnCloseSettings = document.getElementById('btnCloseSettings');
    dom.btnCancelSettings = document.getElementById('btnCancelSettings');
    dom.btnSaveSettings = document.getElementById('btnSaveSettings');
    dom.btnResetSettings = document.getElementById('btnResetSettings');

    dom.cfgStockProvider = document.getElementById('cfgStockProvider');
    dom.cfgRefreshInterval = document.getElementById('cfgRefreshInterval');
    dom.cfgStockApiKey = document.getElementById('cfgStockApiKey');
    dom.cfgTwelveDataKey = document.getElementById('cfgTwelveDataKey');
    dom.cfgBgColor = document.getElementById('cfgBgColor');
    dom.cfgAccentColor = document.getElementById('cfgAccentColor');
    dom.cfgFontScale = document.getElementById('cfgFontScale');
    dom.cfgOpacity = document.getElementById('cfgOpacity');
    dom.cfgOpacityVal = document.getElementById('cfgOpacityVal');
    dom.cfgSafeArea = document.getElementById('cfgSafeArea');
    dom.cfgShowChart = document.getElementById('cfgShowChart');
    dom.cfgShowStocks = document.getElementById('cfgShowStocks');
    dom.cfgShowClock = document.getElementById('cfgShowClock');
    dom.cfgPerfMode = document.getElementById('cfgPerfMode');
    dom.cfgDefaultAsset = document.getElementById('cfgDefaultAsset');
    dom.cfgDefaultTf = document.getElementById('cfgDefaultTf');
    dom.cfgCryptoChecks = document.getElementById('cfgCryptoChecks');
    dom.cfgStockChecks = document.getElementById('cfgStockChecks');
  }

  function applyPreferencesToDom() {
    const root = document.documentElement;
    root.style.setProperty('--bg-canvas', prefs.bgColor || '#050608');
    root.style.setProperty('--accent-color', prefs.accentColor || '#2F81F7');
    root.style.setProperty('--font-scale', String(prefs.fontScale || 1));
    root.style.setProperty('--panel-opacity', String(prefs.widgetOpacity ?? 0.95));

    const safe = MT.Config.SAFE_AREA_PRESETS[prefs.safeAreaMode] || MT.Config.SAFE_AREA_PRESETS.left;
    root.style.setProperty('--safe-top', safe.top);
    root.style.setProperty('--safe-right', safe.right);
    root.style.setProperty('--safe-bottom', safe.bottom);
    root.style.setProperty('--safe-left', safe.left);

    dom.workspace.classList.toggle('hide-chart', !prefs.showChart);
    dom.workspace.classList.toggle('hide-stocks', !prefs.showStocks);
    dom.shell.classList.toggle('hide-clock', !prefs.showClock);
    document.body.classList.toggle('perf-mode', Boolean(prefs.performanceMode));

    MT.Chart.resize();
  }

  function statusToCssClass(status) {
    switch (status) {
      case 'LIVE':
        return 'state-live';
      case 'DELAYED':
      case 'STALE':
        return 'state-delayed';
      case 'CACHED':
        return 'state-cached';
      case 'MARKET CLOSED':
        return 'state-closed';
      case 'OFFLINE':
      case 'UNAVAILABLE':
      case 'DATA UNAVAILABLE':
        return 'state-unavailable';
      default:
        return '';
    }
  }

  function renderSparklineSvg(svgEl, values, isUp) {
    if (!svgEl) return;
    if (!Array.isArray(values) || values.length < 2) {
      svgEl.innerHTML = '';
      return;
    }
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const w = 64;
    const h = 22;
    const pad = 2;
    const pts = values.map((v, idx) => {
      const x = ((idx / (values.length - 1)) * w).toFixed(1);
      const y = (h - pad - ((v - min) / span) * (h - pad * 2)).toFixed(1);
      return `${x},${y}`;
    });
    const stroke = isUp ? '#16C784' : '#EA3943';
    svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svgEl.innerHTML = `<polyline fill="none" stroke="${stroke}" stroke-width="1.35" stroke-linejoin="round" stroke-linecap="round" points="${pts.join(' ')}" />`;
  }

  function buildCryptoRows() {
    dom.cryptoWatchlist.innerHTML = '';
    cryptoRowRefs.clear();

    for (const sym of prefs.cryptoSymbols) {
      const meta = MT.Config.getAssetMeta(sym);
      if (!meta || meta.assetClass !== 'crypto') continue;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'asset-row crypto-row';
      btn.dataset.symbol = meta.symbol;
      btn.setAttribute('role', 'listitem');
      if (meta.symbol === activeSymbol) btn.classList.add('active');

      const ident = document.createElement('div');
      ident.className = 'asset-ident';
      const symLine = document.createElement('div');
      symLine.className = 'asset-symbol-line';
      const symEl = document.createElement('span');
      symEl.className = 'asset-symbol';
      symEl.textContent = meta.symbol;
      const nameEl = document.createElement('span');
      nameEl.className = 'asset-name';
      nameEl.textContent = meta.name;
      symLine.append(symEl, nameEl);

      const freshEl = document.createElement('span');
      freshEl.className = 'asset-freshness';
      freshEl.textContent = 'CONNECTING';
      ident.append(symLine, freshEl);

      const sparkBox = document.createElement('div');
      sparkBox.className = 'sparkline-box';
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      sparkBox.appendChild(svg);

      const quoteBox = document.createElement('div');
      quoteBox.className = 'asset-quote';
      const priceEl = document.createElement('span');
      priceEl.className = 'asset-price';
      priceEl.textContent = '--';
      const chgEl = document.createElement('span');
      chgEl.className = 'asset-change neutral';
      chgEl.textContent = '--';
      quoteBox.append(priceEl, chgEl);

      btn.append(ident, sparkBox, quoteBox);
      btn.addEventListener('click', () => selectChartAsset(meta.symbol));

      dom.cryptoWatchlist.appendChild(btn);
      cryptoRowRefs.set(meta.symbol, { btn, freshEl, svg, priceEl, chgEl });
    }
  }

  function buildStockAndIndexRows() {
    dom.stockWatchlist.innerHTML = '';
    stockRowRefs.clear();

    for (const sym of prefs.stockSymbols) {
      const meta = MT.Config.getAssetMeta(sym);
      if (!meta || meta.assetClass !== 'stock') continue;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'asset-row stock-row';
      btn.dataset.symbol = meta.symbol;
      btn.setAttribute('role', 'listitem');
      if (meta.symbol === activeSymbol) btn.classList.add('active');

      const ident = document.createElement('div');
      ident.className = 'asset-ident';
      const symLine = document.createElement('div');
      symLine.className = 'asset-symbol-line';
      const symEl = document.createElement('span');
      symEl.className = 'asset-symbol';
      symEl.textContent = meta.symbol;
      const nameEl = document.createElement('span');
      nameEl.className = 'asset-name';
      nameEl.textContent = meta.name;
      symLine.append(symEl, nameEl);

      const freshEl = document.createElement('span');
      freshEl.className = 'asset-freshness';
      freshEl.textContent = 'KEY REQUIRED';
      ident.append(symLine, freshEl);

      const quoteBox = document.createElement('div');
      quoteBox.className = 'asset-quote';
      const priceEl = document.createElement('span');
      priceEl.className = 'asset-price';
      priceEl.textContent = '--';
      const chgEl = document.createElement('span');
      chgEl.className = 'asset-change neutral';
      chgEl.textContent = '--';
      quoteBox.append(priceEl, chgEl);

      btn.append(ident, quoteBox);
      btn.addEventListener('click', () => selectChartAsset(meta.symbol));

      dom.stockWatchlist.appendChild(btn);
      stockRowRefs.set(meta.symbol, { btn, freshEl, priceEl, chgEl });
    }

    dom.indicesList.innerHTML = '';
    indexRowRefs.clear();
    for (const idx of MT.Config.INDEX_CATALOG) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'index-row';
      btn.dataset.symbol = idx.symbol;
      if (idx.symbol === activeSymbol) btn.classList.add('active');

      const ident = document.createElement('div');
      ident.className = 'asset-ident';
      const symLine = document.createElement('div');
      symLine.className = 'asset-symbol-line';
      const symEl = document.createElement('span');
      symEl.className = 'asset-symbol';
      symEl.textContent = idx.name;
      const tickerEl = document.createElement('span');
      tickerEl.className = 'asset-name mono';
      tickerEl.textContent = idx.symbol;
      symLine.append(symEl, tickerEl);

      const freshEl = document.createElement('span');
      freshEl.className = 'asset-freshness';
      freshEl.textContent = 'DATA UNAVAILABLE';
      ident.append(symLine, freshEl);

      const quoteBox = document.createElement('div');
      quoteBox.className = 'asset-quote';
      const priceEl = document.createElement('span');
      priceEl.className = 'asset-price';
      priceEl.textContent = '--';
      const chgEl = document.createElement('span');
      chgEl.className = 'asset-change neutral';
      chgEl.textContent = '--';
      quoteBox.append(priceEl, chgEl);

      btn.append(ident, quoteBox);
      btn.addEventListener('click', () => selectChartAsset(idx.symbol));

      dom.indicesList.appendChild(btn);
      indexRowRefs.set(idx.symbol, { btn, freshEl, priceEl, chgEl });
    }
  }

  function updateCryptoRows(payload) {
    const quotesMap = (payload && payload.quotes) || {};
    const sparks = (payload && payload.sparklines) || {};
    let maxTs = 0;

    for (const [sym, refs] of cryptoRowRefs.entries()) {
      const q = quotesMap[sym];
      if (refs.quote === q && refs.sparkline === sparks[sym] && refs.rendered) continue;
      refs.quote = q;
      refs.rendered = true;
      if (!q || !Number.isFinite(q.price)) {
        refs.priceEl.textContent = '--';
        refs.chgEl.textContent = '--';
        refs.chgEl.className = 'asset-change neutral';
        refs.freshEl.textContent = MT.Connection.isOnline() ? (q?.status || 'UNAVAILABLE') : 'OFFLINE';
        refs.freshEl.className = 'asset-freshness';
        continue;
      }

      refs.priceEl.textContent = formatQuotePrice(q, false);
      const isUp = q.changePct >= 0;
      const arrow = q.changePct > 0 ? '▲ ' : q.changePct < 0 ? '▼ ' : '';
      refs.chgEl.textContent = arrow + MT.Config.formatChange(q.changePct);
      refs.chgEl.className = `asset-change ${q.changePct > 0 ? 'up' : q.changePct < 0 ? 'down' : 'neutral'}`;

      const tsStr = q.marketDate || (q.timestamp ? MT.Config.formatShortTime(q.timestamp) : '');
      refs.freshEl.textContent = tsStr ? `${q.status} · ${tsStr}` : q.status;
      refs.freshEl.className = `asset-freshness ${statusToCssClass(q.status)}`;

      if (sparks[sym]) {
        if (refs.sparkline !== sparks[sym] || refs.sparklineUp !== isUp) {
          renderSparklineSvg(refs.svg, sparks[sym], isUp);
          refs.sparkline = sparks[sym];
          refs.sparklineUp = isUp;
        }
      }

      if (q.fetchedAt && q.fetchedAt > maxTs) maxTs = q.fetchedAt;
      if (sym === activeSymbol) {
        updateChartHeaderQuote(q, false);
      }
    }

    if (maxTs > lastSuccessfulUpdateMs) {
      lastSuccessfulUpdateMs = maxTs;
      dom.lastUpdateText.textContent = MT.Config.formatTimestamp(lastSuccessfulUpdateMs);
    }
  }

  function updateStockRows(payload) {
    const quotesMap = (payload && payload.quotes) || {};
    const configured = Boolean(payload && payload.configured);
    dom.stockConfigBanner.classList.toggle('hidden', configured);

    const providerLabels = {
      finnhub: 'Finnhub',
      twelvedata: 'Twelve Data',
      alphavantage: 'Alpha Vantage'
    };
    dom.stockProviderLabel.textContent = configured
      ? (providerLabels[prefs.stockProvider] || 'Configured')
      : 'Key Required';

    let maxTs = 0;

    function applyToRefs(sym, refs, isIndex) {
      const q = quotesMap[sym];
      if (!q || !Number.isFinite(q.price)) {
        refs.priceEl.textContent = '--';
        refs.chgEl.textContent = '--';
        refs.chgEl.className = 'asset-change neutral';
        if (!configured) {
          refs.freshEl.textContent = 'KEY REQUIRED';
          refs.freshEl.className = 'asset-freshness state-unavailable';
        } else if (q && q.reason) {
          refs.freshEl.textContent = `${q.status || 'DATA UNAVAILABLE'} · ${q.reason}`;
          refs.freshEl.className = `asset-freshness ${statusToCssClass(q.status || 'DATA UNAVAILABLE')}`;
        } else {
          refs.freshEl.textContent = MT.Connection.isOnline() ? 'DATA UNAVAILABLE' : 'OFFLINE';
          refs.freshEl.className = 'asset-freshness state-unavailable';
        }
        return;
      }

      refs.priceEl.textContent = formatQuotePrice(q, isIndex);
      const arrow = q.changePct > 0 ? '▲ ' : q.changePct < 0 ? '▼ ' : '';
      refs.chgEl.textContent = arrow + MT.Config.formatChange(q.changePct);
      refs.chgEl.className = `asset-change ${q.changePct > 0 ? 'up' : q.changePct < 0 ? 'down' : 'neutral'}`;

      const tsStr = q.marketDate || (q.timestamp ? MT.Config.formatShortTime(q.timestamp) : '');
      refs.freshEl.textContent = tsStr ? `${q.status} · ${tsStr}` : q.status;
      refs.freshEl.className = `asset-freshness ${statusToCssClass(q.status)}`;
      if (q.fetchedAt && q.fetchedAt > maxTs) maxTs = q.fetchedAt;

      if (sym === activeSymbol) {
        updateChartHeaderQuote(q, isIndex);
      }
    }

    for (const [sym, refs] of stockRowRefs.entries()) {
      applyToRefs(sym, refs, false);
    }
    for (const [sym, refs] of indexRowRefs.entries()) {
      applyToRefs(sym, refs, true);
    }

    const anyIndexPrice = MT.Config.INDEX_CATALOG.some((i) => quotesMap[i.symbol] && typeof quotesMap[i.symbol].price === 'number');
    dom.indicesStatusMeta.textContent = anyIndexPrice ? 'Index Feed' : 'Twelve Data / Paid';

    if (maxTs > lastSuccessfulUpdateMs) {
      lastSuccessfulUpdateMs = maxTs;
      dom.lastUpdateText.textContent = MT.Config.formatTimestamp(lastSuccessfulUpdateMs);
    }
  }

  function formatQuotePrice(quote, isIndex) {
    if (quote.provider === 'binance') return MT.Config.formatPrice(quote.price, true) + ' USDT';
    return MT.Config.formatPrice(quote.price, isIndex);
  }

  function updateChartHeaderQuote(q, isIndex) {
    if (!q || !Number.isFinite(q.price)) {
      dom.chartLivePrice.textContent = '--';
      dom.chartLiveChange.textContent = '--';
      dom.chartLiveChange.className = 'chart-live-change tabular neutral';
      return;
    }
    dom.chartLivePrice.textContent = MT.Config.formatPrice(q.price, isIndex);
    const arrow = q.changePct > 0 ? '▲ ' : q.changePct < 0 ? '▼ ' : '';
    dom.chartLiveChange.textContent = arrow + MT.Config.formatChange(q.changePct);
    dom.chartLiveChange.className = `chart-live-change tabular ${q.changePct > 0 ? 'up' : q.changePct < 0 ? 'down' : 'neutral'}`;
  }

  function updateOhlcvStrip(candle) {
    const meta = MT.Config.getAssetMeta(activeSymbol);
    const isIndex = meta && meta.assetClass === 'index';
    if (!candle) {
      dom.ohlcvOpen.textContent = '--';
      dom.ohlcvHigh.textContent = '--';
      dom.ohlcvLow.textContent = '--';
      dom.ohlcvClose.textContent = '--';
      dom.ohlcvVol.textContent = '--';
      return;
    }
    dom.ohlcvOpen.textContent = MT.Config.formatPrice(candle.open, isIndex);
    dom.ohlcvHigh.textContent = MT.Config.formatPrice(candle.high, isIndex);
    dom.ohlcvLow.textContent = MT.Config.formatPrice(candle.low, isIndex);
    dom.ohlcvClose.textContent = MT.Config.formatPrice(candle.close, isIndex);
    dom.ohlcvVol.textContent = candle.volume ? MT.Config.formatVolume(candle.volume) : '--';
  }

  function updateTimeframeButtons() {
    const supported = MT.Chart.getSupportedTimeframes(activeSymbol);
    const buttons = dom.timeframeBar.querySelectorAll('.tf-btn');
    buttons.forEach((btn) => {
      const tf = btn.dataset.tf;
      const isSupported = supported.includes(tf);
      btn.disabled = !isSupported;
      btn.classList.toggle('active', tf === activeTimeframe);
      btn.title = isSupported ? `Timeframe ${tf}` : `${tf} is not supported by the active data provider`;
    });

    if (supported.length > 0 && !supported.includes(activeTimeframe)) {
      activeTimeframe = supported.includes('1d') ? '1d' : supported[0];
      buttons.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tf === activeTimeframe);
      });
    }
  }

  function highlightActiveRow() {
    for (const [sym, r] of cryptoRowRefs.entries()) r.btn.classList.toggle('active', sym === activeSymbol);
    for (const [sym, r] of stockRowRefs.entries()) r.btn.classList.toggle('active', sym === activeSymbol);
    for (const [sym, r] of indexRowRefs.entries()) r.btn.classList.toggle('active', sym === activeSymbol);
  }

  async function loadChartForActiveSelection() {
    const symbol = activeSymbol;
    const meta = MT.Config.getAssetMeta(symbol);
    if (!meta) return;
    dom.chartSymbol.textContent = symbol;
    dom.chartName.textContent = meta.name;
    const feed = meta.assetClass === 'crypto' ? MT.Crypto : MT.Stocks;
    updateChartHeaderQuote(feed.getQuote(symbol), meta.assetClass === 'index');
    updateTimeframeButtons();
    const timeframe = activeTimeframe;
    const key = symbol + ':' + timeframe;
    if (historyRequest && historyKey === key && prefs.showChart && !MT.Connection.isSuspended()) return;
    cancelHistory();
    MT.Crypto.setChartStream(null, null);
    if (!prefs.showChart) { MT.Chart.destroy(); return; }
    if (MT.Connection.isSuspended()) return;
    if (!MT.Chart.init(dom.chartContainer, { onOhlcv: updateOhlcvStrip })) {
      showChartFailure(symbol, 'UNAVAILABLE', 'The local chart renderer could not initialize.');
      return;
    }
    const request = new AbortController();
    historyRequest = request;
    historyKey = key;
    MT.Chart.setSymbolTimeframe(symbol, timeframe);
    MT.Chart.setData([], symbol);
    dom.chartOverlay.classList.remove('hidden');
    dom.chartOverlayAction.classList.add('hidden');
    dom.chartOverlayTitle.textContent = 'Loading ' + symbol + ' (' + timeframe + ')';
    dom.chartOverlayDesc.textContent = '';
    dom.chartSourceMeta.textContent = 'Loading history';
    try {
      const result = await feed.fetchKlines(symbol, timeframe, request.signal);
      if (request !== historyRequest || request.signal.aborted) return;
      if (result.candles.length) {
        MT.Chart.setData(result.candles, symbol);
        chartProvider = result.provider;
        chartStatus = result.status;
        const pair = result.provider === 'binance' ? ' / USDT' :
          meta.assetClass === 'crypto' ? ' / USD' : '';
        dom.chartName.textContent = meta.name + pair;
        dom.chartSourceMeta.textContent = 'Source: ' + result.provider + ' · ' + result.status;
        dom.chartOverlay.classList.add('hidden');
        if (chartProvider === 'binance' && result.status === 'DELAYED') MT.Crypto.setChartStream(symbol, timeframe);
        return;
      }
      showChartFailure(symbol, result.status, result.reason);
      if (meta.assetClass !== 'crypto') dom.chartOverlayAction.classList.remove('hidden');
    } catch (_) {
      if (request === historyRequest && !request.signal.aborted) {
        showChartFailure(symbol, 'UNAVAILABLE', 'The chart could not load valid history.');
      }
    } finally {
      if (historyRequest === request) historyRequest = null;
      if (!request.signal.aborted && meta.assetClass === 'crypto' && MT.Connection.isOnline()) {
        historyTimer = setTimeout(() => {
          if (!MT.Crypto.isWsConnected() || chartStatus !== 'LIVE') loadChartForActiveSelection();
          else historyTimer = setTimeout(loadChartForActiveSelection, 300000);
        }, 120000);
      }
    }
  }

  function showChartFailure(symbol, status, reason) {
    dom.chartSourceMeta.textContent = status;
    dom.chartOverlayTitle.textContent = symbol + ' candlestick history unavailable';
    dom.chartOverlayDesc.textContent = reason || 'No valid candles for this timeframe. Try another interval or refresh when the provider is reachable.';
    dom.chartOverlay.classList.remove('hidden');
  }

  function selectChartAsset(symbol) {
    if (!MT.Config.getAssetMeta(symbol)) return;
    activeSymbol = symbol;
    highlightActiveRow();
    loadChartForActiveSelection();
  }

  function selectTimeframe(tf) {
    const supported = MT.Chart.getSupportedTimeframes(activeSymbol);
    if (!supported.includes(tf)) return;
    activeTimeframe = tf;
    updateTimeframeButtons();
    loadChartForActiveSelection();
  }

  function updateGlobalConnectionUi() {
    const online = MT.Connection.isOnline();
    const suspended = MT.Connection.isSuspended();
    const wsOk = MT.Crypto.isWsConnected();
    const cryptoMode = MT.Crypto.getProviderMode();

    let label = 'CONNECTING';
    let dotClass = 'status-dot';

    if (!online) {
      label = 'OFFLINE (CACHED)';
      dotClass = 'status-dot offline';
    } else if (suspended) {
      label = 'PAUSED';
      dotClass = 'status-dot delayed';
    } else if (wsOk) {
      label = 'LIVE STREAM';
      dotClass = 'status-dot live';
    } else {
      label = cryptoMode === 'cached' ? 'NO STREAM' : `${cryptoMode.toUpperCase()} REST`;
      dotClass = 'status-dot delayed';
    }

    dom.connectionLabel.textContent = label;
    dom.connectionDot.className = dotClass;

    const cryptoLabelMap = {
      binance: wsOk ? 'Binance WS' : 'Binance REST',
      coinbase: 'Coinbase REST',
      coingecko: 'CoinGecko REST'
    };
    dom.cryptoProviderLabel.textContent = online ? (cryptoLabelMap[cryptoMode] || 'Crypto') : 'Offline';

    const stockName = MT.Stocks.hasAnyKey() ? prefs.stockProvider : 'unconfigured';
    dom.footerProviderStatus.textContent = `Providers: ${cryptoLabelMap[cryptoMode] || cryptoMode} / ${stockName}`;
  }

  /* Settings Modal */
  function populateSettingsForm() {
    dom.cfgStockProvider.value = prefs.stockProvider;
    dom.cfgRefreshInterval.value = String(prefs.refreshIntervalSec);
    dom.cfgStockApiKey.value = prefs.stockApiKey || '';
    dom.cfgTwelveDataKey.value = prefs.twelveDataApiKey || '';

    dom.cfgBgColor.value = prefs.bgColor || '#050608';
    dom.cfgAccentColor.value = prefs.accentColor || '#2F81F7';
    dom.cfgFontScale.value = String(prefs.fontScale || 1);
    dom.cfgOpacity.value = String(prefs.widgetOpacity ?? 0.95);
    dom.cfgOpacityVal.textContent = `${Math.round((prefs.widgetOpacity ?? 0.95) * 100)}%`;
    dom.cfgSafeArea.value = prefs.safeAreaMode || 'left';

    dom.cfgShowChart.checked = Boolean(prefs.showChart);
    dom.cfgShowStocks.checked = Boolean(prefs.showStocks);
    dom.cfgShowClock.checked = Boolean(prefs.showClock);
    dom.cfgPerfMode.checked = Boolean(prefs.performanceMode);

    dom.cfgDefaultAsset.innerHTML = '';
    const allAssets = [...MT.Config.CRYPTO_CATALOG, ...MT.Config.STOCK_CATALOG];
    for (const a of allAssets) {
      const opt = document.createElement('option');
      opt.value = a.symbol;
      opt.textContent = `${a.symbol} — ${a.name}`;
      dom.cfgDefaultAsset.appendChild(opt);
    }
    dom.cfgDefaultAsset.value = prefs.defaultAsset || 'BTC';
    dom.cfgDefaultTf.value = prefs.defaultTimeframe || '1h';

    dom.cfgCryptoChecks.innerHTML = '';
    for (const c of MT.Config.CRYPTO_CATALOG) {
      const label = document.createElement('label');
      label.className = 'check-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = c.symbol;
      cb.checked = prefs.cryptoSymbols.includes(c.symbol);
      label.append(cb, ` ${c.symbol}`);
      dom.cfgCryptoChecks.appendChild(label);
    }

    dom.cfgStockChecks.innerHTML = '';
    for (const s of MT.Config.STOCK_CATALOG) {
      const label = document.createElement('label');
      label.className = 'check-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = s.symbol;
      cb.checked = prefs.stockSymbols.includes(s.symbol);
      label.append(cb, ` ${s.symbol}`);
      dom.cfgStockChecks.appendChild(label);
    }
  }

  function openSettings() {
    populateSettingsForm();
    dom.settingsBackdrop.classList.remove('hidden');
  }

  function closeSettings() {
    dom.settingsBackdrop.classList.add('hidden');
  }

  function saveSettingsFromModal() {
    const selectedCrypto = Array.from(dom.cfgCryptoChecks.querySelectorAll('input:checked')).map((i) => i.value);
    const selectedStocks = Array.from(dom.cfgStockChecks.querySelectorAll('input:checked')).map((i) => i.value);

    const next = {
      ...prefs,
      stockProvider: dom.cfgStockProvider.value,
      refreshIntervalSec: Number(dom.cfgRefreshInterval.value) || 60,
      stockApiKey: dom.cfgStockApiKey.value.trim(),
      twelveDataApiKey: dom.cfgTwelveDataKey.value.trim(),
      bgColor: dom.cfgBgColor.value,
      accentColor: dom.cfgAccentColor.value,
      fontScale: Number(dom.cfgFontScale.value) || 1,
      widgetOpacity: Number(dom.cfgOpacity.value) || 0.95,
      safeAreaMode: dom.cfgSafeArea.value,
      showChart: dom.cfgShowChart.checked,
      showStocks: dom.cfgShowStocks.checked,
      showClock: dom.cfgShowClock.checked,
      performanceMode: dom.cfgPerfMode.checked,
      defaultAsset: dom.cfgDefaultAsset.value,
      defaultTimeframe: dom.cfgDefaultTf.value,
      cryptoSymbols: selectedCrypto.length ? selectedCrypto : ['BTC'],
      stockSymbols: selectedStocks.length ? selectedStocks : ['NVDA']
    };

    applyPreferencePatch(next, true);
    closeSettings();
  }

  function applyPreferencePatch(patch, switchDefaultChart) {
    const prevCrypto = JSON.stringify(prefs.cryptoSymbols);
    const prevStocks = JSON.stringify(prefs.stockSymbols);
    const prevPerf = prefs.performanceMode;
    const prevChart = prefs.showChart;
    const prevStocksVisible = prefs.showStocks;
    const stockFields = ['stockProvider', 'stockApiKey', 'twelveDataApiKey', 'refreshIntervalSec', 'stockSymbols', 'showStocks', 'performanceMode'];
    const stockChanged = stockFields.some((key) => key in patch && JSON.stringify(prefs[key]) !== JSON.stringify(patch[key]));

    prefs = { ...prefs, ...patch };
    MT.Storage.savePreferences(prefs);
    applyPreferencesToDom();

    if (prevPerf !== prefs.performanceMode) {
      MT.Crypto.setPerformanceMode(prefs.performanceMode);
    }

    if (JSON.stringify(prefs.cryptoSymbols) !== prevCrypto) {
      buildCryptoRows();
      MT.Crypto.setActiveSymbols(prefs.cryptoSymbols);
    }

    if (JSON.stringify(prefs.stockSymbols) !== prevStocks) {
      buildStockAndIndexRows();
    }

    if (stockChanged) {
      clearTimeout(settingsTimer);
      if (prevStocksVisible !== prefs.showStocks || 'stockProvider' in patch || 'stockApiKey' in patch || 'twelveDataApiKey' in patch) {
        cancelHistory();
        MT.Stocks.cancel();
      }
      settingsTimer = setTimeout(() => {
        MT.Stocks.applyConfig(prefs);
        if (MT.Config.getAssetMeta(activeSymbol)?.assetClass !== 'crypto') loadChartForActiveSelection();
      }, 350);
    }
    if (prevChart !== prefs.showChart && !switchDefaultChart) loadChartForActiveSelection();

    if (switchDefaultChart) {
      activeSymbol = prefs.defaultAsset || activeSymbol;
      activeTimeframe = prefs.defaultTimeframe || activeTimeframe;
      highlightActiveRow();
      loadChartForActiveSelection();
    } else {
      updateTimeframeButtons();
    }
    updateGlobalConnectionUi();
  }

  function handleResetPreferences() {
    clearTimeout(settingsTimer);
    prefs = MT.Storage.resetPreferences();
    activeSymbol = prefs.defaultAsset;
    activeTimeframe = prefs.defaultTimeframe;
    applyPreferencesToDom();
    buildCryptoRows();
    buildStockAndIndexRows();
    MT.Crypto.setPerformanceMode(prefs.performanceMode);
    MT.Crypto.setActiveSymbols(prefs.cryptoSymbols);
    MT.Stocks.applyConfig(prefs);
    highlightActiveRow();
    loadChartForActiveSelection();
    updateGlobalConnectionUi();
    if (!dom.settingsBackdrop.classList.contains('hidden')) {
      populateSettingsForm();
    }
  }

  function bindEvents() {
    dom.timeframeBar.querySelectorAll('.tf-btn').forEach((btn) => {
      btn.addEventListener('click', () => selectTimeframe(btn.dataset.tf));
    });

    dom.btnRefreshNow.addEventListener('click', () => {
      MT.Crypto.refreshNow();
      MT.Stocks.refreshNow();
      loadChartForActiveSelection();
    });

    dom.btnOpenSettings.addEventListener('click', openSettings);
    dom.btnBannerConfigure.addEventListener('click', openSettings);
    dom.chartOverlayAction.addEventListener('click', openSettings);
    dom.btnCloseSettings.addEventListener('click', closeSettings);
    dom.btnCancelSettings.addEventListener('click', closeSettings);
    dom.btnSaveSettings.addEventListener('click', saveSettingsFromModal);
    dom.btnResetSettings.addEventListener('click', handleResetPreferences);

    dom.cfgOpacity.addEventListener('input', () => {
      dom.cfgOpacityVal.textContent = `${Math.round(Number(dom.cfgOpacity.value) * 100)}%`;
    });

    dom.settingsBackdrop.addEventListener('click', (e) => {
      if (e.target === dom.settingsBackdrop) closeSettings();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !dom.settingsBackdrop.classList.contains('hidden')) {
        closeSettings();
      }
    });

    global.addEventListener('pagehide', () => {
      cancelHistory();
      clearTimeout(settingsTimer);
      MT.Connection.destroy();
      MT.Clock.stop();
      MT.Crypto.destroy();
      MT.Stocks.destroy();
      MT.Chart.destroy();
    });
    global.addEventListener('pageshow', (event) => { if (event.persisted) global.location.reload(); });
  }

  function bootstrap() {
    if (initialized) return;
    initialized = true;
    cacheDom();
    prefs = MT.Storage.loadPreferences();
    activeSymbol = prefs.defaultAsset || 'BTC';
    activeTimeframe = prefs.defaultTimeframe || '1h';

    applyPreferencesToDom();
    buildCryptoRows();
    buildStockAndIndexRows();

    MT.Connection.init();
    const clockElements = {
      headerDate: dom.headerDate,
      jakarta: dom.clockJakarta,
      newYork: dom.clockNewYork,
      london: dom.clockLondon,
      tokyo: dom.clockTokyo,
      headerSummary: dom.globalMarketSummary,
      footerUs: dom.footerUsSession,
      footerCrypto: dom.footerCryptoSession,
      footerNet: dom.footerNetStatus
    };
    if (!MT.Connection.isSuspended()) MT.Clock.start(clockElements);

    MT.Crypto.on('quotes', updateCryptoRows);
    MT.Crypto.on('status', () => {
      updateGlobalConnectionUi();
      if (!MT.Crypto.isWsConnected() && chartStatus === 'LIVE' && chartProvider === 'binance') {
        chartStatus = 'STALE';
        dom.chartSourceMeta.textContent = 'Source: binance · STALE';
      }
    });
    MT.Crypto.on('klineTick', (ev) => {
      if (chartProvider !== 'binance' || MT.Connection.isSuspended()) return;
      if (!MT.Chart.updateRealtimeCandle(ev.symbol, ev.timeframe, ev.candle)) return;
      if (chartStatus !== 'LIVE') dom.chartSourceMeta.textContent = 'Source: binance · LIVE';
      chartStatus = 'LIVE';
      if (ev.candle && ev.symbol === activeSymbol) {
        const q = MT.Crypto.getQuote(activeSymbol);
        if (q) updateChartHeaderQuote(q, false);
      }
    });

    MT.Stocks.on('quotes', updateStockRows);
    MT.Stocks.on('status', updateGlobalConnectionUi);

    MT.Connection.on('online', updateGlobalConnectionUi);
    MT.Connection.on('offline', () => {
      cancelHistory();
      updateGlobalConnectionUi();
      loadChartForActiveSelection();
    });
    MT.Connection.on('pauseChange', updateGlobalConnectionUi);

    MT.Crypto.init(prefs);
    MT.Stocks.init(prefs);
    MT.Connection.on('pauseChange', (paused) => {
      if (paused) {
        cancelHistory();
        MT.Clock.stop();
      } else {
        MT.Clock.start(clockElements);
        MT.Chart.resize();
        if (!MT.Connection.isOnline()) loadChartForActiveSelection();
      }
    });
    MT.Connection.on('resume', () => { cancelHistory(); loadChartForActiveSelection(); });
    MT.Lively.init(applyPreferencePatch, handleResetPreferences);

    bindEvents();
    highlightActiveRow();
    loadChartForActiveSelection();
    updateGlobalConnectionUi();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(window);
