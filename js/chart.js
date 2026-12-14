(function (global) {
  'use strict';

  const MT = (global.MarketTerminal = global.MarketTerminal || {});

  let chart = null;
  let candleSeries = null;
  let volumeSeries = null;
  let resizeObserver = null;
  let containerEl = null;
  let currentSymbol = 'BTC';
  let currentTimeframe = '1h';
  let latestCandle = null;
  let currentCandles = [];
  let callbacks = {};

  function createChartInstance(hostEl) {
    containerEl = hostEl;
    if (!global.LightweightCharts) {
      return false;
    }

    chart = global.LightweightCharts.createChart(hostEl, {
      width: hostEl.clientWidth || 640,
      height: hostEl.clientHeight || 360,
      layout: {
        background: { type: 'solid', color: 'transparent' },
        textColor: '#8B949E',
        fontFamily: "'JetBrains Mono', 'Cascadia Mono', monospace",
        fontSize: 11
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.04)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.04)' }
      },
      crosshair: {
        mode: global.LightweightCharts.CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(255, 255, 255, 0.22)',
          width: 1,
          style: 2,
          labelBackgroundColor: '#1B202B'
        },
        horzLine: {
          color: 'rgba(255, 255, 255, 0.22)',
          width: 1,
          style: 2,
          labelBackgroundColor: '#1B202B'
        }
      },
      rightPriceScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        scaleMargins: { top: 0.08, bottom: 0.22 }
      },
      timeScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        timeVisible: true,
        secondsVisible: false
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true }
    });

    candleSeries = chart.addCandlestickSeries({
      upColor: '#16C784',
      downColor: '#EA3943',
      borderUpColor: '#16C784',
      borderDownColor: '#EA3943',
      wickUpColor: '#16C784',
      wickDownColor: '#EA3943'
    });

    volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      scaleMargins: { top: 0.80, bottom: 0 }
    });

    chart.subscribeCrosshairMove((param) => {
      if (!callbacks.onOhlcv) return;
      if (!param || !param.time || !param.seriesData) {
        if (latestCandle) callbacks.onOhlcv(latestCandle);
        return;
      }
      const c = param.seriesData.get(candleSeries);
      const v = param.seriesData.get(volumeSeries);
      if (c) {
        callbacks.onOhlcv({
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: v ? v.value : null
        });
      } else if (latestCandle) {
        callbacks.onOhlcv(latestCandle);
      }
    });

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        if (!chart || MT.Connection.isSuspended() || !entries.length) return;
        const rect = entries[0].contentRect;
        if (rect.width > 10 && rect.height > 10) {
          chart.applyOptions({
            width: Math.floor(rect.width),
            height: Math.floor(rect.height)
          });
        }
      });
      resizeObserver.observe(hostEl);
    }

    return true;
  }

  function setData(candles, symbol) {
    currentCandles = Array.isArray(candles) ? candles : [];
    if (!candleSeries || !volumeSeries) return;

    if (currentCandles.length === 0) {
      candleSeries.setData([]);
      volumeSeries.setData([]);
      latestCandle = null;
      if (callbacks.onOhlcv) callbacks.onOhlcv(null);
      return;
    }

    const meta = MT.Config.getAssetMeta(symbol);
    const samplePrice = currentCandles[currentCandles.length - 1].close;
    let precision = 2;
    let minMove = 0.01;
    if (samplePrice < 0.01) {
      precision = 6;
      minMove = 0.000001;
    } else if (samplePrice < 1) {
      precision = 4;
      minMove = 0.0001;
    } else if (samplePrice < 10) {
      precision = 3;
      minMove = 0.001;
    }

    candleSeries.applyOptions({
      priceFormat: {
        type: 'price',
        precision,
        minMove
      }
    });

    const ohlc = currentCandles.map((c) => ({
      time: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close
    }));

    const hasVol = currentCandles.some((c) => c.volume && c.volume > 0);
    const vols = hasVol
      ? currentCandles.map((c) => c.volume === null ? { time: c.time } : ({
          time: c.time,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(22, 199, 132, 0.28)' : 'rgba(234, 57, 67, 0.28)'
        }))
      : [];

    candleSeries.setData(ohlc);
    volumeSeries.setData(vols);
    chart.timeScale().fitContent();

    latestCandle = currentCandles[currentCandles.length - 1];
    if (callbacks.onOhlcv) callbacks.onOhlcv(latestCandle);
    if (meta && meta.assetClass === 'crypto') {
      chart.applyOptions({ timeScale: { timeVisible: true } });
    }
  }

  function updateRealtimeCandle(symbol, timeframe, candle) {
    if (symbol !== currentSymbol || timeframe !== currentTimeframe || !candleSeries || !candle || !latestCandle || candle.time < latestCandle.time) {
      return;
    }
    candleSeries.update({
      time: candle.time,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close
    });
    if (volumeSeries && typeof candle.volume === 'number' && candle.volume > 0) {
      volumeSeries.update({
        time: candle.time,
        value: candle.volume,
        color: candle.close >= candle.open ? 'rgba(22, 199, 132, 0.28)' : 'rgba(234, 57, 67, 0.28)'
      });
    }
    latestCandle = candle;
    if (callbacks.onOhlcv) callbacks.onOhlcv(candle);
    return true;
  }

  function setSymbolTimeframe(symbol, timeframe) {
    currentSymbol = symbol;
    currentTimeframe = timeframe;
  }

  function getSupportedTimeframes(symbol) {
    const meta = MT.Config.getAssetMeta(symbol);
    if (!meta) return [];
    if (meta.assetClass === 'crypto') {
      const p = MT.Crypto.getActiveProviderForChart();
      return MT.Config.PROVIDER_TIMEFRAMES[p] || ['1h', '1d'];
    }
    const stockProv = MT.Stocks.getActiveChartProvider();
    return MT.Config.PROVIDER_TIMEFRAMES[stockProv] || [];
  }

  function resize() {
    if (chart && containerEl && !MT.Connection.isSuspended() && containerEl.clientWidth && containerEl.clientHeight) {
      chart.applyOptions({
        width: Math.floor(containerEl.clientWidth),
        height: Math.floor(containerEl.clientHeight)
      });
    }
  }

  function init(hostEl, cbMap) {
    callbacks = cbMap || {};
    return Boolean(chart) || createChartInstance(hostEl);
  }

  function destroy() {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (chart) {
      chart.remove();
      chart = null;
    }
    candleSeries = volumeSeries = latestCandle = null;
  }

  MT.Chart = {
    init,
    destroy,
    setData,
    updateRealtimeCandle,
    setSymbolTimeframe,
    getSupportedTimeframes,
    resize
  };
})(window);
