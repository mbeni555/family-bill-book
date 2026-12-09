// Public settings for the Family Bill Book. Nothing in this file is a secret.
export const CONFIG = {
  // OAuth "Web application" client ID from Google Cloud (not a secret).
  clientId: '792090457301-m27h2voch4570l8cje4q57buud5cgu98.apps.googleusercontent.com',

  // The only Google accounts that can open the app.
  // Google Sheets sharing is the real lock on the data; this list is a second check.
  allowedEmails: ['mbeni555@gmail.com', 'sbeni005@gmail.com'],

  // The 2026 Bill Book. Other years are listed in a hidden "App" tab inside each book.
  firstBookId: '1bKz6aot4AcZEAhKsDU2nAclaiFRvnhRRJZXaGFLDq7E',
};
