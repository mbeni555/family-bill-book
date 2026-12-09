// Thin wrapper around the Google Sheets and Drive REST APIs. No business rules here.
import { getToken, expire } from './auth.js';

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function call(url, { method = 'GET', body } = {}, retry = true) {
  const token = await getToken();
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && retry) {
    expire();
    return call(url, { method, body }, false);
  }
  if (!res.ok) {
    let message = `Google returned an error (${res.status}).`;
    try {
      const j = await res.json();
      if (j && j.error && j.error.message) message = j.error.message;
    } catch (e) { /* keep default message */ }
    if (res.status === 429) message = 'Google is busy right now. Wait a minute and try again.';
    throw new ApiError(message, res.status);
  }
  if (res.status === 204) return null;
  return res.json();
}

// Spreadsheet metadata: title and tabs (sheetId, title, index, hidden).
export async function getBook(id) {
  const fields = 'spreadsheetId,properties.title,sheets.properties(sheetId,title,index,hidden)';
  const j = await call(`${SHEETS}/${id}?fields=${encodeURIComponent(fields)}`);
  return {
    id: j.spreadsheetId,
    title: j.properties.title,
    sheets: j.sheets.map((s) => s.properties),
  };
}

// Returns one array of rows per requested range, in the same order.
export async function batchGetValues(id, ranges, render = 'UNFORMATTED_VALUE') {
  if (!ranges.length) return [];
  const params = new URLSearchParams({ valueRenderOption: render });
  ranges.forEach((r) => params.append('ranges', r));
  const j = await call(`${SHEETS}/${id}/values:batchGet?${params.toString()}`);
  return j.valueRanges.map((v) => v.values || []);
}

// Writes values as if typed in the sheet, so HYPERLINK formulas and dates work.
export function batchUpdateValues(id, data) {
  if (!data.length) return Promise.resolve(null);
  return call(`${SHEETS}/${id}/values:batchUpdate`, {
    method: 'POST',
    body: { valueInputOption: 'USER_ENTERED', data },
  });
}

export function batchUpdate(id, requests) {
  return call(`${SHEETS}/${id}:batchUpdate`, { method: 'POST', body: { requests } });
}

export async function createSpreadsheet(title) {
  const j = await call(SHEETS, { method: 'POST', body: { properties: { title } } });
  return { id: j.spreadsheetId, sheets: j.sheets.map((s) => s.properties) };
}

// Copies one tab (values, formatting, validation) into another spreadsheet.
export function copySheetTo(sourceId, sheetId, destinationId) {
  return call(`${SHEETS}/${sourceId}/sheets/${sheetId}:copyTo`, {
    method: 'POST',
    body: { destinationSpreadsheetId: destinationId },
  });
}

// Shares a file this app created with another Google account as an editor.
export function shareFile(fileId, email) {
  return call(`${DRIVE}/${fileId}/permissions?sendNotificationEmail=false`, {
    method: 'POST',
    body: { type: 'user', role: 'writer', emailAddress: email },
  });
}
