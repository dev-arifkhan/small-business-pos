'use strict';
const crypto = require('crypto');

const N = 32768, R = 8, P = 1, KEYLEN = 64;
const MAXMEM = 128 * 1024 * 1024;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
  return ['scrypt', N, R, P, salt.toString('base64'), hash.toString('base64')].join('$');
}

function verifyPassword(password, stored) {
  try {
    const [scheme, n, r, p, saltB64, hashB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length,
      { N: Number(n), r: Number(r), p: Number(p), maxmem: MAXMEM });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch (_) { return false; }
}

// Used to keep login timing similar for unknown usernames.
const DUMMY_HASH = hashPassword(crypto.randomBytes(8).toString('hex'));

module.exports = { hashPassword, verifyPassword, DUMMY_HASH };
