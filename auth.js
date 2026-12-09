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
let currentEmail = null;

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
    waiter = { resolve, reject };
    tokenClient.requestAccessToken(options);
  });
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => {
      waiter = null;
      reject(new AuthError('Signing in took too long.'));
    }, ms)),
  ]);
}

async function silentToken() {
  const options = { prompt: '' };
  if (currentEmail) options.hint = currentEmail;
  return withTimeout(request(options), 8000);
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

export function isAllowed(email) {
  return CONFIG.allowedEmails.map((e) => e.toLowerCase()).includes(String(email).toLowerCase());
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
  if (!isAllowed(email)) {
    revokeToken(token);
    accessToken = null;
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
  if (!isAllowed(confirmed)) {
    revokeToken(token);
    accessToken = null;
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
