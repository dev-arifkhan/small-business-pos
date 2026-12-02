'use strict';
// Builds the receipt / invoice HTML. Every dynamic value is escaped. Used for the in-app preview,
// printing (standard + thermal) and PDF export.
const Money = require('../shared/money');

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function fmtDate(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function build(sale, S, logoDataUrl) {
  const cur = { code: S.currency_code, symbol: S.currency_symbol };
  const m = (v) => esc(Money.fmt(v, cur));
  const thermal = S.receipt_width !== 'a4';
  const mm = thermal ? Number(S.receipt_width) : 210;
  const px = { small: 10, medium: 12, large: 14 }[S.receipt_font] || 12;
  const showCode = S.receipt_show_code;
  const voided = sale.status === 'voided';

  const header = [];
  if (S.receipt_show_logo && logoDataUrl) header.push(`<div class="c"><img class="logo" src="${esc(logoDataUrl)}" alt=""></div>`);
  header.push(`<div class="c store">${esc(S.store_name)}</div>`);
  if (S.store_address) header.push(`<div class="c pre">${esc(S.store_address)}</div>`);
  if (S.phone) header.push(`<div class="c">Tel: ${esc(S.phone)}</div>`);
  if (S.email) header.push(`<div class="c">${esc(S.email)}</div>`);
  if (S.gstin) header.push(`<div class="c">GSTIN: ${esc(S.gstin)}</div>`);
  if (S.receipt_header_note) header.push(`<div class="c">${esc(S.receipt_header_note)}</div>`);

  const meta = `
    <div class="title c">${S.tax_enabled || sale.tax_rate_bp > 0 ? 'TAX INVOICE' : 'INVOICE'}</div>
    ${voided ? '<div class="void c">*** VOIDED ***</div>' : ''}
    <div class="row"><span>Invoice:</span><b>${esc(sale.invoice_no)}</b></div>
    <div class="row"><span>Date:</span><span>${esc(fmtDate(sale.created_at))}</span></div>
    <div class="row"><span>Cashier:</span><span>${esc(sale.cashier_name)}</span></div>`;

  let items;
  if (thermal) {
    items = sale.items.map((it) => `
      <div class="item">
        <div class="nm">${esc(it.name)}${showCode && it.code ? ` <span class="code">[${esc(it.code)}]</span>` : ''}</div>
        <div class="row"><span>${it.qty} × ${m(it.unit_price)}</span><span>${m(it.gross)}</span></div>
        ${it.discount > 0 ? `<div class="row disc"><span>${esc(it.discount_label || 'Discount')}</span><span>-${m(it.discount)}</span></div>` : ''}
      </div>`).join('');
  } else {
    items = `<table class="grid"><thead><tr><th>#</th><th class="l">Item</th>${showCode ? '<th class="l">Code</th>' : ''}
      <th>Qty</th><th>Unit price</th><th>Discount</th><th>Amount</th></tr></thead><tbody>${
      sale.items.map((it, i) => `<tr><td>${i + 1}</td><td class="l">${esc(it.name)}</td>${showCode ? `<td class="l">${esc(it.code || '')}</td>` : ''}
        <td>${it.qty}</td><td>${m(it.unit_price)}</td>
        <td>${it.discount > 0 ? `-${m(it.discount)}<div class="small">${esc(it.discount_label || '')}</div>` : '—'}</td>
        <td>${m(it.net)}</td></tr>`).join('')}</tbody></table>`;
  }

  const t = [];
  t.push(`<div class="row"><span>Subtotal</span><span>${m(sale.subtotal)}</span></div>`);
  if (sale.line_discount > 0) t.push(`<div class="row"><span>Item discounts</span><span>-${m(sale.line_discount)}</span></div>`);
  if (sale.bill_discount > 0) t.push(`<div class="row"><span>${esc(sale.bill_discount_label || 'Bill discount')}</span><span>-${m(sale.bill_discount)}</span></div>`);
  if (sale.tax_rate_bp > 0) {
    const rate = Money.bpToStr(sale.tax_rate_bp);
    t.push(sale.tax_inclusive
      ? `<div class="row small"><span>Includes ${esc(sale.tax_name)} @ ${rate}%</span><span>${m(sale.tax_total)}</span></div>`
      : `<div class="row"><span>${esc(sale.tax_name)} @ ${rate}%</span><span>${m(sale.tax_total)}</span></div>`);
  }
  t.push(`<div class="row grand"><span>TOTAL</span><span>${m(sale.total)}</span></div>`);
  if (sale.discount_total > 0) t.push(`<div class="row small"><span>You saved</span><span>${m(sale.discount_total)}</span></div>`);

  const pay = [
    `<div class="row"><span>Payment method</span><span>${esc(sale.payment_method)}</span></div>`,
    `<div class="row"><span>Amount paid</span><span>${m(sale.amount_received)}</span></div>`,
  ];
  if (sale.payment_method === 'Cash' && sale.change_due > 0) pay.push(`<div class="row"><span>Change returned</span><span>${m(sale.change_due)}</span></div>`);

  const css = `
    @page { margin: ${thermal ? '0' : '14mm'}; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; }
    body { font-family: "Segoe UI", Arial, sans-serif; color: #000; font-size: ${px}px; line-height: 1.35;
      ${thermal ? `width: ${mm - 6}mm; padding: 2mm 3mm;` : 'max-width: 180mm; margin: 0 auto; padding: 0;'} }
    .c { text-align: center; } .pre { white-space: pre-line; } .small { font-size: ${px - 2}px; color: #333; }
    .store { font-size: ${px + 5}px; font-weight: 700; margin: 2px 0; }
    .logo { max-height: ${thermal ? 16 : 22}mm; max-width: 60%; margin-bottom: 2px; }
    .title { font-weight: 700; letter-spacing: 1px; margin-top: 6px; }
    .void { font-weight: 700; font-size: ${px + 4}px; border: 2px solid #000; margin: 4px 0; padding: 2px; }
    .row { display: flex; justify-content: space-between; gap: 8px; } .row span:last-child, .row b:last-child { text-align: right; white-space: nowrap; }
    hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    .item { margin-bottom: 4px; } .nm { font-weight: 600; word-break: break-word; } .code { font-weight: 400; color: #333; font-size: ${px - 2}px; }
    .disc { color: #222; font-style: italic; }
    .grand { font-size: ${px + 3}px; font-weight: 700; border-top: 1px solid #000; border-bottom: 1px solid #000; padding: 3px 0; margin: 4px 0; }
    .grid { width: 100%; border-collapse: collapse; margin: 8px 0; } .grid th, .grid td { padding: 5px 6px; border-bottom: 1px solid #ccc; text-align: right; }
    .grid th { border-bottom: 2px solid #000; } .grid .l { text-align: left; }
    .totals { ${thermal ? '' : 'width: 80mm; margin-left: auto;'} }
    .footer { text-align: center; margin-top: 8px; white-space: pre-line; }`;

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(sale.invoice_no)}</title><style>${css}</style></head><body>
    ${header.join('')}<hr>${meta}<hr>${items}${thermal ? '<hr>' : ''}
    <div class="totals">${t.join('')}<hr>${pay.join('')}</div><hr>
    <div class="footer">${esc(S.invoice_footer)}</div></body></html>`;
}

module.exports = { build, esc };
