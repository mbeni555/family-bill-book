// Public settings for the Family Bill Book. Nothing in this file is a secret.
export const CONFIG = {
  // OAuth "Web application" client ID from Google Cloud (not a secret).
  clientId: '792090457301-m27h2voch4570l8cje4q57buud5cgu98.apps.googleusercontent.com',

  // The only Google accounts that can open the app.
  // Google Sheets sharing is the real lock on the data; this list is a second check.
  allowedEmails: ['mbeni555@gmail.com', 'sbeni005@gmail.com'],

  // The 2026 Bill Book. Other 2026+ years are listed in a hidden "App" tab inside each book.
  firstBookId: '1bKz6aot4AcZEAhKsDU2nAclaiFRvnhRRJZXaGFLDq7E',

  // Older bill books (legacy spreadsheet layout), shown read-only in the year dropdown.
  archiveBooks: [
    { year: 2017, id: '11R4sBut9n2sWfb6_fq7K9NFoqzfCmreQm4YmznTLehk', title: '2017 Bill Book', readOnly: true },
    { year: 2018, id: '1rf8ZM3914Hk_UwqdTjVNpe5AXeVfIcFWyS36gj0DCPs', title: '2018 Bill Book', readOnly: true },
    { year: 2019, id: '1br4u5KBi3Vobt-0oOOEOqXdH_cu4ZNwF46Np9Tz0xcU', title: '2019 Bill Book', readOnly: true },
    { year: 2021, id: '1ri8rxCGpV-_89LMu0_OdU_51ICFfFoXjqcqoO3JrRlg', title: '2021 Bill Book', readOnly: true },
    { year: 2022, id: '11SUSm58toyV79hxKM7clJth5yOShTT1dCoz0XrSmNYc', title: '2022 Bill Book', readOnly: true },
    { year: 2025, id: '1-CCpA9jHG9HVcNCulct5QL_6B0nr5J5WNpJ5PXQmRBY', title: '2025 Bill Book', readOnly: true },
  ],
};
