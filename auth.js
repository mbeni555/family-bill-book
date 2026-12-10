// Google sign-in (Google Identity Services, token model). No secrets are used in the browser.
import { CONFIG } from './config.js';

const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
].join(' ');

export class AuthError extends Error {}

let tokenClient = null;
let accessToken = null;
let tokenExpiry = 0;
let waiter = null; // { resolve, reject } for the request in flight
let silentInFlight = null; // deduplicates concurrent silent token refreshes
let currentEmail = null;

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function waitForGoogle(timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (window.google && window.google.accounts && window.google.accounts.oauth2) return resolve();
      if (Date.now() - started > timeoutMs) {
        return reject(new AuthError('Google sign-in did not load. Check your connection and reload.'));
      }
      setTimeout(check, 100);
    };
    check();
  });
}

export async function init() {
  await waitForGoogle();
  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: CONFIG.clientId,
    scope: SCOPES,
    callback: (resp) => {
      const w = waiter;
      waiter = null;
      if (!w) return;
      if (resp.error) {
        w.reject(new AuthError(resp.error === 'access_denied'
          ? 'Access was not granted. Tap Sign in and allow the permissions.'
          : (resp.error_description || resp.error)));
        return;
      }
      accessToken = resp.access_token;
      tokenExpiry = Date.now() + (Number(resp.expires_in || 3600) - 120) * 1000;
      w.resolve(accessToken);
    },
    error_callback: (err) => {
      const w = waiter;
      waiter = null;
      if (!w) return;
      const friendly = {
        popup_closed: 'Sign-in was cancelled.',
        popup_failed_to_open: 'Your browser blocked the Google sign-in window. Allow pop-ups and try again.',
      };
      w.reject(new AuthError(friendly[err && err.type] || 'Google sign-in did not finish. Try again.'));
    },
  });
}

function request(options) {
  return new Promise((resolve, reject) => {
    if (waiter) {
      waiter.reject(new AuthError('A sign-in request was superseded. Try again.'));
    }
    waiter = { resolve, reject };
    tokenClient.requestAccessToken(options);
  });
}

function withTimeout(promise, ms) {
  let timer = null;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        waiter = null;
        reject(new AuthError('Signing in took too long.'));
      }, ms);
    }),
  ]);
}

function silentToken() {
  if (silentInFlight) return silentInFlight;
  const options = { prompt: '' };
  if (currentEmail) options.hint = currentEmail;
  silentInFlight = withTimeout(request(options), 8000).finally(() => {
    silentInFlight = null;
  });
  return silentInFlight;
}

async function fetchEmail(token) {
  const res = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new AuthError('Could not read your Google account.');
  const info = await res.json();
  if (!info.email || !info.email_verified) throw new AuthError('Your Google account email is not verified.');
  return info.email.toLowerCase();
}

export async function isAllowed(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  const hashes = (CONFIG.allowedEmailHashes || []).map((h) => String(h).trim().toLowerCase()).filter(Boolean);
  const plain = (CONFIG.allowedEmails || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean);
  if (!hashes.length && !plain.length) return true;
  if (plain.includes(normalized)) return true;
  if (hashes.length && globalThis.crypto && globalThis.crypto.subtle) {
    const hash = await sha256Hex(normalized);
    return hashes.includes(hash);
  }
  return false;
}

function revokeToken(token) {
  if (token && window.google && window.google.accounts) {
    window.google.accounts.oauth2.revoke(token, () => {});
  }
}

// Interactive sign-in (must be started by a tap).
export async function signIn() {
  const token = await request({ prompt: 'select_account' });
  const email = await fetchEmail(token);
  if (!(await isAllowed(email))) {
    revokeToken(token);
    expire();
    throw new AuthError(`${email} is not on the family list. Sign in with one of the allowed accounts.`);
  }
  currentEmail = email;
  return email;
}

// Quiet sign-in for a returning user on this device.
export async function restore(email) {
  currentEmail = email.toLowerCase();
  const token = await silentToken();
  const confirmed = await fetchEmail(token);
  if (!(await isAllowed(confirmed))) {
    revokeToken(token);
    expire();
    throw new AuthError('This account is no longer on the family list.');
  }
  currentEmail = confirmed;
  return confirmed;
}

export async function getToken() {
  if (accessToken && Date.now() < tokenExpiry) return accessToken;
  try {
    return await silentToken();
  } catch (e) {
    throw new AuthError('Your Google sign-in expired. Sign in again.');
  }
}

// Drop the cached token so the next call fetches a fresh one.
export function expire() {
  accessToken = null;
  tokenExpiry = 0;
}

// Sign out on this device (does not revoke Google access).
export function forget() {
  expire();
  currentEmail = null;
}
