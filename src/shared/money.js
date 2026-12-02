'use strict';
// Shared money helpers (used by the main process and the renderer).
// All money is stored as integer minor units (paise/cents). Percentages are
// stored as basis points (10% = 1000).
(function (root) {
  const Money = {
    fmt(minor, cur) {
      cur = cur || { code: 'INR', symbol: '₹' };
      const neg = minor < 0;
      const abs = Math.abs(Math.round(minor || 0)) / 100;
      const locale = cur.code === 'INR' ? 'en-IN' : 'en-US';
      const s = abs.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return (neg ? '-' : '') + (cur.symbol || '') + s;
    },
    // "12.5" -> 1250. Returns null when invalid.
    parse(str) {
      if (typeof str === 'number') str = String(str);
      if (typeof str !== 'string') return null;
      str = str.trim();
      if (!/^\d{1,9}(\.\d{1,2})?$/.test(str)) return null;
      const [i, f = ''] = str.split('.');
      return parseInt(i, 10) * 100 + parseInt((f + '00').slice(0, 2), 10);
    },
    toInput(minor) {
      if (minor == null) return '';
      const n = Math.round(minor);
      return Math.floor(n / 100) + '.' + String(n % 100).padStart(2, '0');
    },
    // "2.5" -> 250 basis points. Returns null when invalid.
    parsePercent(str) {
      if (typeof str === 'number') str = String(str);
      if (typeof str !== 'string') return null;
      str = str.trim();
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(str)) return null;
      const [i, f = ''] = str.split('.');
      const bp = parseInt(i, 10) * 100 + parseInt((f + '00').slice(0, 2), 10);
      return bp > 10000 ? null : bp;
    },
    bpToStr(bp) {
      const v = (bp || 0) / 100;
      return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
    },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Money;
  else root.Money = Money;
})(typeof window !== 'undefined' ? window : globalThis);
