(function (global) {
  'use strict';

  const MT = (global.MarketTerminal = global.MarketTerminal || {});

  const TIME_FORMATTERS = {
    jakarta: new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }),
    newyork: new Intl.DateTimeFormat('en-GB', {
      timeZone: 'America/New_York',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }),
    london: new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }),
    tokyo: new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Tokyo',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  };

  const DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: '2-digit'
  });

  let timerId = null;
  let lastCache = {};
  let els = {};

  function setTextIfChanged(key, el, text) {
    if (!el || lastCache[key] === text) return;
    lastCache[key] = text;
    el.textContent = text;
  }

  function tick() {
    if (MT.Connection.isSuspended()) return;
    const now = new Date();

    setTextIfChanged('date', els.headerDate, DATE_FORMATTER.format(now));
    setTextIfChanged('jkt', els.jakarta, TIME_FORMATTERS.jakarta.format(now));
    setTextIfChanged('nyc', els.newYork, TIME_FORMATTERS.newyork.format(now));
    setTextIfChanged('lon', els.london, TIME_FORMATTERS.london.format(now));
    setTextIfChanged('tyo', els.tokyo, TIME_FORMATTERS.tokyo.format(now));

    const usSession = MT.MarketSession.getUsMarketSession(now);
    const cryptoSession = MT.MarketSession.getCryptoMarketSession();

    setTextIfChanged(
      'hdrSummary',
      els.headerSummary,
      `US Session: ${usSession.shortLabel} · Crypto: ${cryptoSession.label}`
    );
    setTextIfChanged('ftrUs', els.footerUs, `US Equities: ${usSession.label}`);
    setTextIfChanged('ftrCrypto', els.footerCrypto, `Crypto: ${cryptoSession.label}`);

    const netText = MT.Connection.isOnline() ? 'Network: ONLINE' : 'Network: OFFLINE';
    setTextIfChanged('ftrNet', els.footerNet, netText);
    if (els.footerNet) {
      els.footerNet.className = MT.Connection.isOnline() ? 'up' : 'down';
    }
  }

  function start(elements) {
    els = elements || {};
    if (timerId) clearInterval(timerId);
    tick();
    timerId = setInterval(tick, 1000);
  }

  function stop() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  MT.Clock = {
    start,
    stop,
    tick
  };
})(window);
