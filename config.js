// Public settings for the Family Bill Book. No secrets or personal emails live here.
export const CONFIG = {
  // OAuth "Web application" client ID from Google Cloud (public by design, not a secret).
  // Restrict Authorized JavaScript Origins to your GitHub Pages origin and keep the OAuth
  // consent screen in "Testing" mode with only your family's Google accounts as Test Users.
  clientId: '792090457301-m27h2voch4570l8cje4q57buud5cgu98.apps.googleusercontent.com',

  // SHA-256 hashes (hex, lowercased email) of Google accounts allowed to open the app.
  // Google Sheets sharing + OAuth Testing mode are the real locks on the data; this is a second
  // UI-level check that avoids publishing plaintext email addresses in a public repository.
  allowedEmailHashes: [
    '7111fa32c889c636c1e5397bbbeca0aa20bd450284ff978b97cc0c44af38ef48',
    '5f9c630b3c67764bb61bd56b9ae7c1aebb8f6d65e301c83a21a2e12fbad11853',
  ],

  // The 2026 Bill Book (must be set to "Restricted" in Google Drive — never "Anyone with the link").
  // Other 2026+ years are listed in a hidden "App" tab inside each book.
  // Leave blank to prompt for the sheet URL once per device instead.
  firstBookId: '1bKz6aot4AcZEAhKsDU2nAclaiFRvnhRRJZXaGFLDq7E',

  // Older bill books (legacy spreadsheet layout), shown read-only in the year dropdown.
  // Ensure every archive sheet is also set to "Restricted" in Google Drive.
  archiveBooks: [
    { year: 2017, id: '11R4sBut9n2sWfb6_fq7K9NFoqzfCmreQm4YmznTLehk', title: '2017 Bill Book', readOnly: true },
    { year: 2018, id: '1rf8ZM3914Hk_UwqdTjVNpe5AXeVfIcFWyS36gj0DCPs', title: '2018 Bill Book', readOnly: true },
    { year: 2019, id: '1br4u5KBi3Vobt-0oOOEOqXdH_cu4ZNwF46Np9Tz0xcU', title: '2019 Bill Book', readOnly: true },
    { year: 2021, id: '1ri8rxCGpV-_89LMu0_OdU_51ICFfFoXjqcqoO3JrRlg', title: '2021 Bill Book', readOnly: true },
    { year: 2022, id: '11SUSm58toyV79hxKM7clJth5yOShTT1dCoz0XrSmNYc', title: '2022 Bill Book', readOnly: true },
    { year: 2025, id: '1-CCpA9jHG9HVcNCulct5QL_6B0nr5J5WNpJ5PXQmRBY', title: '2025 Bill Book', readOnly: true },
  ],
};
