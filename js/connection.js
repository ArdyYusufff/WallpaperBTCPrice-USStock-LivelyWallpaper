(function (global) {
  'use strict';

  const MT = (global.MarketTerminal = global.MarketTerminal || {});

  const listeners = {
    online: new Set(),
    offline: new Set(),
    resume: new Set(),
    pauseChange: new Set()
  };

  let online = navigator.onLine !== false;
  let livelyPaused = false;
  let suspended = false;
  let heartbeatTimer;
  let events;

  function on(name, callback) {
    listeners[name].add(callback);
    return () => listeners[name].delete(callback);
  }

  function emit(name, payload) {
    listeners[name].forEach((callback) => callback(payload));
  }

  function updateHeartbeat() {
    clearInterval(heartbeatTimer);
    if (suspended || !online) return;
    let lastHeartbeat = Date.now();
    heartbeatTimer = setInterval(() => {
      const now = Date.now();
      const elapsed = now - lastHeartbeat;
      lastHeartbeat = now;
      if (elapsed > 20000) emit('resume', { reason: 'system_wake' });
    }, 5000);
  }

  function updateSuspension() {
    const next = livelyPaused || document.hidden;
    if (next === suspended) return;
    suspended = next;
    updateHeartbeat();
    emit('pauseChange', suspended);
    if (!suspended && online) emit('resume', { reason: 'visible' });
  }

  function setLivelyPaused(paused) {
    livelyPaused = paused;
    updateSuspension();
  }

  function init() {
    if (events) return;
    events = new AbortController();
    const options = { signal: events.signal };
    online = navigator.onLine !== false;
    suspended = livelyPaused || document.hidden;
    global.addEventListener('online', () => {
      if (online) return;
      online = true;
      updateHeartbeat();
      emit('online');
      if (!suspended) emit('resume', { reason: 'network_online' });
    }, options);
    global.addEventListener('offline', () => {
      if (!online) return;
      online = false;
      updateHeartbeat();
      emit('offline');
    }, options);
    document.addEventListener('visibilitychange', updateSuspension, options);
    updateHeartbeat();
  }

  function destroy() {
    events?.abort();
    events = null;
    clearInterval(heartbeatTimer);
    Object.values(listeners).forEach((group) => group.clear());
  }

  MT.Connection = {
    init, destroy, on, setLivelyPaused,
    isOnline: () => online,
    isSuspended: () => suspended
  };
})(window);
