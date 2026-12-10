// Public settings for the Family Bill Book. Nothing in this file is a secret or PII.
export const CONFIG = {
  // OAuth "Web application" client ID from Google Cloud (public by design, not a secret).
  // Restrict Authorized JavaScript Origins to your GitHub Pages origin and keep the OAuth
  // consent screen in "Testing" mode with only your family's Google accounts as Test Users.
  clientId: '792090457301-m27h2voch4570l8cje4q57buud5cgu98.apps.googleusercontent.com',

  // Optional SHA-256 hashes (hex, lowercased email) of Google accounts allowed to open the app.
  // Google Sheets sharing + OAuth Testing mode are the real locks on the data; this is a second
  // UI-level check that avoids publishing plaintext email addresses in a public repository.
  allowedEmailHashes: [
    '7111fa32c889c636c1e5397bbbeca0aa20bd450284ff978b97cc0c44af38ef48',
    '5f9c630b3c67764bb61bd56b9ae7c1aebb8f6d65e301c83a21a2e12fbad11853',
  ],

  // Leave blank so no Google Spreadsheet IDs are committed to a public repo.
  // Each device connects once by pasting the sheet URL/ID or opening a #book=<ID> setup link,
  // and additional years + read-only archive books live in the private sheet's hidden "App" tab.
  firstBookId: '',

  // Optional fallback archive books (prefer storing these in your private sheet's hidden "App" tab).
  archiveBooks: [],
};
