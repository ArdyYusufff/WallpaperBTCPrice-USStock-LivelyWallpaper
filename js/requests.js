(function (global) {
  'use strict';

  const MT = global.MarketTerminal;
  // Per wallpaper instance. Provider responses also enforce account/IP-wide quotas.
  const limits = {
    binance: [100, Infinity], coinbase: [60, Infinity], coingecko: [10, Infinity],
    finnhub: [60, Infinity], twelvedata: [8, 800], alphavantage: [5, 25]
  };
  const budgets = new Map();

  function quotaError() {
    const error = new Error('Provider rate limit');
    error.status = 429;
    return error;
  }

  async function json(provider, url, timeout, signal, cost = 1) {
    signal?.throwIfAborted();
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    const [minuteLimit, dayLimit] = limits[provider];
    let budget = budgets.get(provider);
    const storageKey = 'mt_provider_budget_' + provider;
    if (!budget) {
      budget = { recent: [], day, daily: 0, until: 0 };
      if (Number.isFinite(dayLimit)) {
        try {
          const saved = JSON.parse(global.localStorage.getItem(storageKey));
          if (saved?.day === day && Number.isInteger(saved.daily) && saved.daily >= 0) budget.daily = saved.daily;
          if (Number.isFinite(saved?.until)) budget.until = saved.until;
        } catch (_) {}
      }
    }
    function persist() {
      if (!Number.isFinite(dayLimit)) return;
      try {
        global.localStorage.setItem(storageKey, JSON.stringify({ day, daily: budget.daily, until: budget.until }));
      } catch (_) {}
    }
    budgets.set(provider, budget);
    if (budget.day !== day) {
      budget.day = day;
      budget.daily = 0;
    }
    budget.recent = budget.recent.filter((entry) => now - entry.time < 60000);
    if (now < budget.until || budget.daily + cost > dayLimit ||
        (provider === 'coinbase' && budget.recent.filter((entry) => now - entry.time < 1000).length >= 8) ||
        budget.recent.reduce((total, entry) => total + entry.cost, 0) + cost > minuteLimit) {
      throw quotaError();
    }
    budget.daily += cost;
    persist();
    budget.recent.push({ time: now, cost });
    const deadline = AbortSignal.timeout(timeout);
    let response;
    try {
      response = await fetch(url, { signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
    } catch (error) {
      if (!signal?.aborted) registerFailure();
      throw error;
    }
    function registerFailure() {
      budget.failures = Math.min(6, (budget.failures || 0) + 1);
      budget.until = Date.now() + 1000 * 2 ** budget.failures + Math.floor(Math.random() * 300);
    }
    if (response.status >= 500) registerFailure();
    else if (response.ok) budget.failures = 0;
    const header = response.headers.get('Retry-After');
    const retry = header === null ? NaN : Number(header) * 1000;
    if (response.status === 429 || (provider === 'binance' && response.status === 418)) {
      const delay = Number.isFinite(retry) ? retry : Date.parse(header) - now;
      budget.until = Date.now() + (delay > 0 ? delay : 65000);
      persist();
      throw quotaError();
    }
    if (!response.ok) {
      const error = new Error('HTTP ' + response.status);
      error.status = response.status;
      throw error;
    }
    const data = await response.json();
    if (Number(data?.code) === 429 || data?.Note ||
        (provider === 'alphavantage' && /limit|frequency|requests per day/i.test(data?.Information || ''))) {
      budget.until = provider === 'alphavantage'
        ? Date.parse(day + 'T00:00:00Z') + 86400000
        : Date.now() + 65000;
      persist();
      throw quotaError();
    }
    signal?.throwIfAborted();
    return data;
  }

  MT.Requests = { json };
})(window);
