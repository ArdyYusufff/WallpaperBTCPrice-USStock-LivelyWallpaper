(function (global) {
  'use strict';

  const MT = (global.MarketTerminal = global.MarketTerminal || {});

  const nyPartsFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });

  function getNyDateParts(date) {
    const parts = nyPartsFormatter.formatToParts(date);
    const map = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }
    const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      weekday: map.weekday,
      hour,
      minute: Number(map.minute),
      second: Number(map.second)
    };
  }

  function isoDate(year, month, day) {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function observedDate(year, month, day) {
    const dt = new Date(Date.UTC(year, month - 1, day));
    const dow = dt.getUTCDay();
    if (dow === 6) {
      dt.setUTCDate(dt.getUTCDate() - 1);
    } else if (dow === 0) {
      dt.setUTCDate(dt.getUTCDate() + 1);
    }
    return isoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }

  function nthWeekdayOfMonth(year, month, targetDow, n) {
    const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const offset = (targetDow - firstDow + 7) % 7;
    const day = 1 + offset + (n - 1) * 7;
    return isoDate(year, month, day);
  }

  function lastWeekdayOfMonth(year, month, targetDow) {
    const lastDate = new Date(Date.UTC(year, month, 0));
    const lastDow = lastDate.getUTCDay();
    const diff = (lastDow - targetDow + 7) % 7;
    return isoDate(year, month, lastDate.getUTCDate() - diff);
  }

  function goodFridayDate(year) {
    // Meeus/Jones/Butcher Gregorian Easter algorithm
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    const easter = new Date(Date.UTC(year, month - 1, day));
    easter.setUTCDate(easter.getUTCDate() - 2);
    return isoDate(easter.getUTCFullYear(), easter.getUTCMonth() + 1, easter.getUTCDate());
  }

  const holidayCache = Object.create(null);

  function getNyseCalendarForYear(year) {
    if (holidayCache[year]) return holidayCache[year];
    const holidays = new Map();
    holidays.set(observedDate(year, 1, 1), "New Year's Day");
    holidays.set(nthWeekdayOfMonth(year, 1, 1, 3), 'MLK Jr. Day');
    holidays.set(nthWeekdayOfMonth(year, 2, 1, 3), "Presidents' Day");
    holidays.set(goodFridayDate(year), 'Good Friday');
    holidays.set(lastWeekdayOfMonth(year, 5, 1), 'Memorial Day');
    if (year >= 2022) {
      holidays.set(observedDate(year, 6, 19), 'Juneteenth');
    }
    holidays.set(observedDate(year, 7, 4), 'Independence Day');
    holidays.set(nthWeekdayOfMonth(year, 9, 1, 1), 'Labor Day');
    const thanksgiving = nthWeekdayOfMonth(year, 11, 4, 4);
    holidays.set(thanksgiving, 'Thanksgiving Day');
    holidays.set(observedDate(year, 12, 25), 'Christmas Day');

    const earlyCloses = new Map();
    // Day before Independence Day (July 3 if weekday)
    const july3Dow = new Date(Date.UTC(year, 6, 3)).getUTCDay();
    if (july3Dow >= 1 && july3Dow <= 5 && !holidays.has(isoDate(year, 7, 3))) {
      earlyCloses.set(isoDate(year, 7, 3), { closeMinutes: 13 * 60, reason: 'Pre-Independence Day Early Close' });
    }
    // Black Friday (Friday after Thanksgiving)
    const tgDate = new Date(thanksgiving + 'T00:00:00Z');
    tgDate.setUTCDate(tgDate.getUTCDate() + 1);
    earlyCloses.set(isoDate(tgDate.getUTCFullYear(), tgDate.getUTCMonth() + 1, tgDate.getUTCDate()), {
      closeMinutes: 13 * 60,
      reason: 'Day After Thanksgiving Early Close'
    });
    // Christmas Eve if weekday and not holiday
    const dec24Dow = new Date(Date.UTC(year, 11, 24)).getUTCDay();
    if (dec24Dow >= 1 && dec24Dow <= 5 && !holidays.has(isoDate(year, 12, 24))) {
      earlyCloses.set(isoDate(year, 12, 24), { closeMinutes: 13 * 60, reason: 'Christmas Eve Early Close' });
    }

    const entry = { holidays, earlyCloses };
    holidayCache[year] = entry;
    return entry;
  }

  function getUsMarketSession(now) {
    const d = now instanceof Date ? now : new Date();
    const ny = getNyDateParts(d);
    const todayIso = isoDate(ny.year, ny.month, ny.day);

    if (ny.weekday === 'Sat' || ny.weekday === 'Sun') {
      return {
        code: 'WEEKEND',
        label: 'WEEKEND (CLOSED)',
        shortLabel: 'CLOSED · Weekend',
        isTradingHours: false,
        isRegular: false
      };
    }

    const cal = getNyseCalendarForYear(ny.year);
    if (cal.holidays.has(todayIso)) {
      const holidayName = cal.holidays.get(todayIso);
      return {
        code: 'HOLIDAY',
        label: `HOLIDAY (${holidayName})`,
        shortLabel: `CLOSED · ${holidayName}`,
        isTradingHours: false,
        isRegular: false
      };
    }

    const mins = ny.hour * 60 + ny.minute;
    const early = cal.earlyCloses.get(todayIso);
    const regularClose = early ? early.closeMinutes : 16 * 60;
    const afterHoursClose = early ? 17 * 60 : 20 * 60;

    if (mins >= 4 * 60 && mins < 9 * 60 + 30) {
      return {
        code: 'PRE_MARKET',
        label: 'PRE-MARKET',
        shortLabel: 'PRE-MARKET',
        isTradingHours: true,
        isRegular: false
      };
    }

    if (mins >= 9 * 60 + 30 && mins < regularClose) {
      return {
        code: 'REGULAR',
        label: early ? `OPEN (${early.reason})` : 'REGULAR SESSION',
        shortLabel: 'OPEN',
        isTradingHours: true,
        isRegular: true
      };
    }

    if (mins >= regularClose && mins < afterHoursClose) {
      return {
        code: 'AFTER_HOURS',
        label: 'AFTER-HOURS',
        shortLabel: 'AFTER-HOURS',
        isTradingHours: true,
        isRegular: false
      };
    }

    return {
      code: 'CLOSED',
      label: 'MARKET CLOSED',
      shortLabel: 'CLOSED',
      isTradingHours: false,
      isRegular: false
    };
  }

  function getCryptoMarketSession() {
    return {
      code: 'OPEN',
      label: '24/7 OPEN',
      isTradingHours: true
    };
  }

  MT.MarketSession = {
    getUsMarketSession,
    getCryptoMarketSession,
    getNyDateParts
  };
})(window);
