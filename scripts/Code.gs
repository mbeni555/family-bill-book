/**
 * 2026 Bill Book — Create New Month
 * --------------------------------------------------------------
 * Paste this code into Extensions → Apps Script in Google Sheets,
 * save, and reload your spreadsheet. A "Bill Book" menu will appear
 * with a "➕ Create New Month" item that reads your Setup tab and
 * generates the next month's sheet.
 *
 * How it decides what to add:
 *   • Active = Yes        → bill is added with Status = "–"
 *   • Active = AutoPay    → bill is added with Status = "⟳ AutoPay"
 *   • Active = No         → bill is skipped
 *
 * The new month is built by duplicating your most recent month
 * (which preserves all formatting, conditional formatting, and
 * dropdowns), then clearing the rows and refilling from Setup.
 */

const MONTH_ABBREV = ['Jan','Feb','Mar','Apr','May','Jun',
                      'Jul','Aug','Sep','Oct','Nov','Dec'];

const CATEGORY_NAMES = [
  'Housing','Utilities','Insurance/Auto','Credit Cards','Loans',
  'Family','Subscriptions','Giving','Other'
];

const STATUS_OPTIONS = ['–','⏳ Pending','✓ Paid','★ PaidOff','⟳ AutoPay'];


// --------------------------------------------------------------
// Custom menu — runs automatically when the sheet is opened.
// --------------------------------------------------------------
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Bill Book')
    .addItem('➕ Create New Month', 'createNewMonth')
    .addItem('🔗 Fix Dashboard Links', 'fixDashboardLinksMenu')
    .addToUi();
}


// --------------------------------------------------------------
// Menu wrapper around fixDashboardLinks that shows a confirmation.
// The bare function is callable internally without a popup.
// --------------------------------------------------------------
function fixDashboardLinksMenu() {
  const fixed = fixDashboardLinks();
  if (fixed === null) return;  // alert already shown by fixDashboardLinks
  SpreadsheetApp.getUi().alert('✓ Updated ' + fixed + ' Dashboard link' +
    (fixed === 1 ? '' : 's') + '.');
}


// --------------------------------------------------------------
// Main entry point — creates the next month.
// --------------------------------------------------------------
function createNewMonth() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ui = SpreadsheetApp.getUi();

  // 1) Find all existing month sheets (name matches "Mmm YYYY")
  const monthRe = /^[A-Z][a-z]{2}\s\d{4}$/;
  const monthSheets = ss.getSheets().filter(s => monthRe.test(s.getName()));
  if (monthSheets.length === 0) {
    ui.alert('No month tabs found. Need at least one existing month to use as a template.');
    return;
  }

  // 2) Sort and grab the latest
  const parseDate = (name) => {
    const [mon, year] = name.split(' ');
    return new Date(parseInt(year, 10), MONTH_ABBREV.indexOf(mon), 1);
  };
  monthSheets.sort((a, b) => parseDate(a.getName()) - parseDate(b.getName()));
  const latest = monthSheets[monthSheets.length - 1];

  // 3) Compute the next month
  const d = parseDate(latest.getName());
  const next = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  const newName = MONTH_ABBREV[next.getMonth()] + ' ' + next.getFullYear();

  if (ss.getSheetByName(newName)) {
    ui.alert('A sheet named "' + newName + '" already exists.');
    return;
  }

  // 4) Read active bills from the Setup tab
  const setup = ss.getSheetByName('Setup');
  if (!setup) {
    ui.alert('Could not find the "Setup" sheet.');
    return;
  }

  // The Setup table starts with header row containing "Bill" in column B.
  // Columns: B=Bill, C=Category, D=Due Day, E=Default Amt, F=Account,
  //          G=URL, H=Active, I=Notes
  const setupData = setup.getRange('B1:I200').getValues();
  let headerRow = -1;
  for (let i = 0; i < setupData.length; i++) {
    if (setupData[i][0] === 'Bill') { headerRow = i; break; }
  }
  if (headerRow === -1) {
    ui.alert('Could not find the Setup table header (looking for "Bill" in column B).');
    return;
  }

  const activeBills = [];
  for (let i = headerRow + 1; i < setupData.length; i++) {
    const r = setupData[i];
    const bill = (r[0] || '').toString().trim();
    const active = (r[6] || '').toString().trim();

    // STOP CONDITION: the only rows in the table region with content in
    // column H (Active) are real bill rows. Blank ad-hoc rows, the "Tip:"
    // footer, the "Categories" section header, and the legend below all
    // have an empty H. We require a bill name AND a known Active value.
    // If we see a row with a bill name but no/unknown Active, stop — we've
    // walked past the bill list.
    if (!bill) continue;                                         // skip blank rows in the middle
    if (active !== 'Yes' && active !== 'No' && active !== 'AutoPay') break;

    if (active === 'No') continue;                               // skip inactive

    activeBills.push({
      bill:    bill,
      cat:     (r[1] || '').toString().trim(),
      dueDay:  r[2],
      amt:     r[3],
      url:     (r[5] || '').toString().trim(),
      active:  active,
      notes:   (r[7] || '').toString().trim()
    });
  }

  // Sort by due day ascending. Bills with no due day fall to the bottom.
  activeBills.sort(function(a, b) {
    const aDay = (typeof a.dueDay === 'number') ? a.dueDay : 999;
    const bDay = (typeof b.dueDay === 'number') ? b.dueDay : 999;
    if (aDay !== bDay) return aDay - bDay;
    // Tie-breaker: alphabetical by bill name so order is stable
    return a.bill.localeCompare(b.bill);
  });

  if (activeBills.length === 0) {
    ui.alert('No active bills found in Setup.');
    return;
  }

  // 5) Duplicate the latest month as a template
  //    Save the name BEFORE any operations — we need it below to re-locate
  //    the latest sheet by name (see comment in step 6).
  const latestName = latest.getName();
  const newSheet = latest.copyTo(ss);
  newSheet.setName(newName);

  // 6) Move new sheet right after the previous month.
  //    Important: Apps Script's getSheets() returns FRESH Sheet objects on
  //    every call, so a cached reference (like `latest`) does NOT compare ===
  //    to any sheet in a freshly-fetched array. That means
  //    ss.getSheets().indexOf(latest) returns -1, and moveActiveSheet(-1 + 2)
  //    silently lands the new tab at position 1 (the first tab).
  //    So: always re-locate the latest sheet by NAME, not by reference.
  const sheetsAfterCopy = ss.getSheets();
  let targetPos = -1;
  for (let i = 0; i < sheetsAfterCopy.length; i++) {
    if (sheetsAfterCopy[i].getName() === latestName) {
      targetPos = i + 2;  // 1-based position immediately after `latest`
      break;
    }
  }
  // Fallback: if for some reason we couldn't find the latest by name,
  // place the new sheet before Income (which sits after the months).
  if (targetPos === -1) {
    for (let i = 0; i < sheetsAfterCopy.length; i++) {
      if (sheetsAfterCopy[i].getName() === 'Income') {
        targetPos = i + 1;  // current 1-based position of Income;
                            // Income will shift down by one.
        break;
      }
    }
  }

  ss.setActiveSheet(newSheet);
  if (targetPos > 0) {
    ss.moveActiveSheet(targetPos);
  }

  // 7) Update the title cell (B2)
  newSheet.getRange('B2').setValue(newName);

  // 8) Find the TOTALS row in the duplicated sheet
  const colC = newSheet.getRange('C6:C200').getValues();
  let totalsRow = -1;
  for (let i = 0; i < colC.length; i++) {
    if (colC[i][0] === 'TOTALS') { totalsRow = 6 + i; break; }
  }
  if (totalsRow === -1) {
    ui.alert('Could not find the TOTALS row in the template.');
    return;
  }

  // 9) Clear data rows between row 6 and TOTALS-1 (cols B through J).
  //
  //    clearContent() removes values but NOT formatting. The template we
  //    just copied was the previous month, which had static background
  //    fills baked into every cell — Housing=peach, Credit Cards=red,
  //    status cells filled green for ✓ Paid, etc. Those static fills
  //    persist after clearContent and show up as ghost colored rows
  //    below the new (shorter or differently-ordered) bill list.
  //
  //    Conditional formatting handles colors for the rows we DO populate
  //    (CF beats static fill when conditions match), so we can safely
  //    reset background and font color across the whole data range. Rows
  //    we don't fill stay clean white; rows we do fill get recolored by CF
  //    based on the new category in column J and status in column F.
  const numDataRows = totalsRow - 6;
  const dataRange = newSheet.getRange(6, 2, numDataRows, 9);
  dataRange.clearContent();
  dataRange.setBackground(null);
  dataRange.setFontColor(null);

  // 10) Make sure we have enough rows — insert more if needed.
  //     Inserted rows inherit formatting from the row above, which can
  //     re-introduce stale fills. After any insert, re-clean the entire
  //     data range so we start from a known-blank state.
  if (activeBills.length > numDataRows) {
    const extra = activeBills.length - numDataRows;
    newSheet.insertRowsBefore(totalsRow, extra);
    totalsRow += extra;
    const expandedRange = newSheet.getRange(6, 2, totalsRow - 6, 9);
    expandedRange.setBackground(null);
    expandedRange.setFontColor(null);
  }

  // 11) Populate the new month
  const safeCell = function(v) {
    return (typeof v === 'string' && /^[\t\r\n]*[=+\-@]/.test(v)) ? "'" + v : v;
  };
  let row = 6;
  for (let i = 0; i < activeBills.length; i++) {
    const b = activeBills[i];
    if (b.dueDay) newSheet.getRange(row, 2).setValue(b.dueDay);    // B: Due
    newSheet.getRange(row, 3).setValue(safeCell(b.bill));          // C: Bill
    if (b.amt) newSheet.getRange(row, 4).setValue(b.amt);          // D: Amount
    // E: Paid — left blank
    const status = b.active === 'AutoPay' ? '⟳ AutoPay' : '–';
    newSheet.getRange(row, 6).setValue(status);                    // F: Status
    if (b.notes) newSheet.getRange(row, 7).setValue(safeCell(b.notes)); // G: Notes
    if (b.url && /^https?:\/\//i.test(b.url)) {                    // H: Link
      const safeUrl = b.url.replace(/[\r\n\t]/g, '').replace(/"/g, '%22');
      const friendly = safeUrl.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0].replace(/"/g, '');
      newSheet.getRange(row, 8).setFormula(
        '=HYPERLINK("' + safeUrl + '","' + friendly + '")'
      );
    }
    if (b.cat) newSheet.getRange(row, 10).setValue(safeCell(b.cat)); // J: hidden Category
    row++;
  }

  // 12) Re-apply dropdown validations on the new range (defensive)
  const statusRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(STATUS_OPTIONS, true)
    .setAllowInvalid(false)
    .build();
  newSheet.getRange(6, 6, totalsRow - 6, 1).setDataValidation(statusRule);

  const catRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(CATEGORY_NAMES, true)
    .setAllowInvalid(true)
    .build();
  newSheet.getRange(6, 10, totalsRow - 6, 1).setDataValidation(catRule);

  // Scroll to the top of the new sheet
  ss.setActiveSheet(newSheet);
  newSheet.getRange('B2').activate();

  // Refresh the Dashboard's hyperlinks so the freshly-created month
  // becomes clickable from the "Jump to a month" grid and the
  // month-by-month overview table. (Excel's internal HYPERLINK syntax
  // doesn't work in Google Sheets, so we replace those formulas with
  // proper RichTextValue URLs — see fixDashboardLinks for details.)
  fixDashboardLinks();

  ui.alert('✓ Created "' + newName + '" with ' + activeBills.length + ' bills.');
}


// --------------------------------------------------------------
// Convert Dashboard's Excel-style internal HYPERLINK formulas into
// Google-Sheets-friendly RichTextValue links.
//
// WHY THIS IS NEEDED:
//   The .xlsx was built with formulas like:
//     =HYPERLINK("#'Jan 2026'!B2", "Jan 2026")
//   That "#'Sheet'!Cell" syntax works in Excel but Google Sheets only
//   honors http(s) URLs inside HYPERLINK(). So these links render as
//   blue underlined text but clicking them does nothing.
//
//   Google Sheets needs a full URL with the spreadsheet ID and the
//   tab's gid (sheet ID):
//     https://docs.google.com/spreadsheets/d/<SS_ID>/edit#gid=<TAB_GID>
//   Both are dynamic, so we resolve them at runtime and rewrite each
//   Dashboard link as a true clickable RichTextValue.
//
// IDEMPOTENT: safe to run any number of times. On a fresh dashboard
// it converts HYPERLINK formulas. On a previously-fixed dashboard it
// re-applies links to cells whose display text matches a sheet name.
// --------------------------------------------------------------
function fixDashboardLinks() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const dashboard = ss.getSheetByName('Dashboard');
  if (!dashboard) {
    SpreadsheetApp.getUi().alert('No Dashboard tab found.');
    return null;
  }

  // Build a map of every sheet name -> a Google Sheets internal URL.
  const ssId = ss.getId();
  const sheetUrls = {};
  ss.getSheets().forEach(function(s) {
    sheetUrls[s.getName()] =
      'https://docs.google.com/spreadsheets/d/' + ssId +
      '/edit#gid=' + s.getSheetId();
  });

  const range = dashboard.getDataRange();
  const formulas = range.getFormulas();
  const values = range.getValues();
  let fixed = 0;

  for (let r = 0; r < formulas.length; r++) {
    for (let c = 0; c < formulas[r].length; c++) {
      const formula = formulas[r][c];
      const value = values[r][c];

      let targetSheet = null;
      let displayText = null;

      if (formula && formula.indexOf('=HYPERLINK') === 0) {
        // Parse a legacy =HYPERLINK("#'Sheet'!A1","Display") formula.
        const m = formula.match(/=HYPERLINK\("([^"]+)","([^"]+)"\)/);
        if (m) {
          targetSheet = m[1]
            .replace(/^#/, '')
            .replace(/^'/, '')
            .replace(/'?!.*$/, '');
          displayText = m[2];
        }
      } else if (!formula && typeof value === 'string' && value) {
        // No formula present. Maybe a previously-converted link whose
        // text matches a sheet name — or a "→ Setup / Income / Annual
        // Roll-up" button. Re-link if its display matches a known sheet.
        const cleaned = value.replace(/^→\s*/, '').trim();
        const sheetGuess = (cleaned === 'Annual Roll-up') ? 'Annual' : cleaned;
        if (sheetUrls[sheetGuess]) {
          targetSheet = sheetGuess;
          displayText = value;
        }
      }

      if (targetSheet && sheetUrls[targetSheet]) {
        const richText = SpreadsheetApp.newRichTextValue()
          .setText(displayText)
          .setLinkUrl(sheetUrls[targetSheet])
          .build();
        dashboard.getRange(r + 1, c + 1).setRichTextValue(richText);
        fixed++;
      }
    }
  }

  return fixed;
}

