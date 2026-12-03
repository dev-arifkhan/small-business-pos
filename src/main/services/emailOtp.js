'use strict';
const { AppError } = require('./errors');

// Public endpoint for this installation's Cloudflare Email OTP Worker.
const DEFAULT_BASE_URL = 'https://small-business-pos-email-otp.arifkhan-pos.workers.dev';

function baseUrl(value = DEFAULT_BASE_URL) {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  let parsed;
  try { parsed = new URL(raw); } catch (_) { throw new AppError('Enter the HTTPS URL of your deployed email OTP service.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new AppError('The email OTP service URL must be a valid HTTPS URL.');
  }
  return raw;
}
async function request(apiUrl, path, payload) {
  const url = baseUrl(apiUrl) + path;
  let response;
  try {
    response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(15000) });
  } catch (_) { throw new AppError('Cannot reach the email verification service. Check your internet connection and service URL.'); }
  let result = {};
  try { result = await response.json(); } catch (_) { /* invalid response */ }
  if (!response.ok || !result.ok) throw new AppError(result.error || 'Email verification failed. Please try again.');
  return result;
}
async function send(apiUrl, email, purpose) {
  const address = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new AppError('Enter a valid email address.');
  if (!['signup', 'link', 'password_reset'].includes(purpose)) throw new AppError('Invalid verification purpose.');
  return request(apiUrl, '/otp/send', { email: address, purpose });
}
async function verify(apiUrl, email, purpose, code) {
  const address = String(email || '').trim().toLowerCase();
  if (!/^\d{6}$/.test(String(code || ''))) throw new AppError('Enter the 6-digit verification code.');
  if (!['signup', 'link', 'password_reset'].includes(purpose)) throw new AppError('Invalid verification purpose.');
  return request(apiUrl, '/otp/verify', { email: address, purpose, code: String(code) });
}
module.exports = { send, verify, baseUrl, DEFAULT_BASE_URL };
