/**
 * Aapulki – website form submissions → Google Sheets (+ Google Drive for blood forms)
 *   • blood requests → a numbered row (अर्ज क्रमांक 0001, 0002, …) in the "blood"
 *                      spreadsheet, and the filled-in application form saved as a
 *                      PDF in Google Drive (the row links to it)
 *   • volunteers     → a row in the "volunteer" spreadsheet
 *
 * Create a new project at https://script.google.com, paste this whole file,
 * fill in SECRET and the two spreadsheet IDs below, then
 * Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * Put the web app URL and the same SECRET into the website's
 * SHEETS_WEBHOOK_URL / SHEETS_WEBHOOK_SECRET.
 * Full steps: README-GOOGLE-SHEETS.md in the website repo.
 */

// Must match SHEETS_WEBHOOK_SECRET on the website. Use a long random string.
const SECRET = 'CHANGE-ME';

// Spreadsheet IDs: the long part of each Sheet's URL,
// https://docs.google.com/spreadsheets/d/<THIS PART>/edit
const BLOOD_SPREADSHEET_ID = '13Y-DLfHQ_l5ejYGxykO7C1i1btqZVch69PkLyvu-7lE'; // Blood requests
const VOLUNTEER_SPREADSHEET_ID = '1cdW4emZ8Ak3YkXGHgSVUxZ1Oh4o5aNkQWPDvQlHYxAM'; // Volunteer registrations

// Google Drive folder for the blood request PDFs.
// Leave PDF_FOLDER_ID empty to use (or create) a folder named PDF_FOLDER_NAME in My Drive,
// or paste a folder's ID (from https://drive.google.com/drive/folders/<THIS PART>).
const PDF_FOLDER_ID = '';
const PDF_FOLDER_NAME = 'Aapulki – Blood Request Forms';

// One spreadsheet file per form. Column order here = column order in the sheet.
// Keys: 'appNo' = application number, 'receivedAt' = time received,
// 'pdfLink' = link to the saved PDF, anything else = a form field.
const SHEETS = {
  blood: {
    spreadsheetId: BLOOD_SPREADSHEET_ID,
    name: 'रक्त सहाय्य विनंती',
    numbered: true,
    columns: [
      ['appNo', 'अर्ज क्रमांक'],
      ['receivedAt', 'दिनांक व वेळ'],
      ['applicantName', 'अर्जदाराचे नाव'],
      ['phone', 'संपर्क क्रमांक'],
      ['bloodType', 'रक्तगट'],
      ['units', 'युनिट'],
      ['address', 'ठिकाण / पत्ता'],
      ['age', 'रुग्णाचे वय'],
      ['pdfLink', 'अर्ज (PDF)'],
    ],
  },
  volunteer: {
    spreadsheetId: VOLUNTEER_SPREADSHEET_ID,
    name: 'स्वयंसेवक नोंदणी',
    columns: [
      ['receivedAt', 'दिनांक व वेळ'],
      ['name', 'नाव'],
      ['phone', 'मोबाईल'],
      ['email', 'ईमेल'],
      ['city', 'शहर'],
      ['profession', 'व्यवसाय'],
      ['message', 'संदेश'],
    ],
  },
};

// Requests (all POST, all carry the secret):
//   { type, data }                          → add a row; numbered forms reply with { appNo }
//   { type, action: 'nextNo' }              → the number the next application will get (preview only)
//   { type, action: 'attachPdf', data: { appNo, applicantName }, pdf }
//                                           → save the PDF to Drive and link it from that row
function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!SECRET || SECRET === 'CHANGE-ME' || body.secret !== SECRET) {
      return reply({ ok: false, error: 'unauthorized' });
    }

    const config = SHEETS[body.type];
    if (!config) return reply({ ok: false, error: 'unknown type' });

    if (body.action === 'nextNo') {
      if (!config.numbered) return reply({ ok: false, error: 'not numbered' });
      return withLock(() => reply({ ok: true, next: formatNo(currentNo(body.type, config) + 1) }));
    }

    if (body.action === 'attachPdf') {
      return reply(attachPdf(config, body.data || {}, body.pdf));
    }

    return reply(addRow(body.type, config, body.data || {}));
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

function addRow(type, config, data) {
  const now = new Date();
  return withLock(() => {
    const sheet = getOrCreateSheet(config);
    let appNo = '';
    if (config.numbered) {
      const n = currentNo(type, config) + 1;
      PropertiesService.getScriptProperties().setProperty(counterKey(type), String(n));
      appNo = formatNo(n);
    }

    const row = config.columns.map(([key]) => {
      if (key === 'appNo') return appNo;
      if (key === 'receivedAt') return Utilities.formatDate(now, 'Asia/Kolkata', 'dd/MM/yyyy HH:mm');
      if (key === 'pdfLink') return '';
      return data[key] == null ? '' : String(data[key]);
    });
    // Write as plain text so values like "0007", "+91…" or "=…" stay exactly as typed.
    sheet.getRange(sheet.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
    return { ok: true, appNo: appNo };
  });
}

function attachPdf(config, data, pdf) {
  const appCol = config.columns.findIndex(([key]) => key === 'appNo');
  const linkCol = config.columns.findIndex(([key]) => key === 'pdfLink');
  if (appCol < 0 || linkCol < 0) return { ok: false, error: 'no pdf column' };
  if (!pdf || !data.appNo) return { ok: false, error: 'missing pdf or appNo' };

  const sheet = getOrCreateSheet(config);
  const last = sheet.getLastRow();
  if (last < 2) return { ok: false, error: 'application not found' };
  const numbers = sheet.getRange(2, appCol + 1, last - 1, 1).getDisplayValues();
  let rowNumber = -1;
  for (let i = numbers.length - 1; i >= 0; i--) {
    if (String(numbers[i][0]) === String(data.appNo)) { rowNumber = i + 2; break; }
  }
  if (rowNumber < 0) return { ok: false, error: 'application not found' };

  const linkCell = sheet.getRange(rowNumber, linkCol + 1);
  if (linkCell.getDisplayValue()) return { ok: false, error: 'pdf already attached' };

  const pdfUrl = savePdf(pdf, data.appNo, data.applicantName, new Date());
  linkCell.setRichTextValue(SpreadsheetApp.newRichTextValue().setText('PDF उघडा').setLinkUrl(pdfUrl).build());
  return { ok: true, pdfUrl: pdfUrl };
}

// The last number given out. Stored in Script Properties so numbers never repeat,
// even if rows are deleted. First time: continues after the rows already in the sheet.
function currentNo(type, config) {
  const stored = Number(PropertiesService.getScriptProperties().getProperty(counterKey(type)));
  if (stored > 0) return stored;
  return Math.max(0, getOrCreateSheet(config).getLastRow() - 1);
}

function counterKey(type) {
  return 'lastAppNo:' + type;
}

function formatNo(n) {
  return String(n).padStart(4, '0');
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// Saves the base64 PDF to the Drive folder, named after the applicant. Returns its link.
function savePdf(base64, appNo, applicantName, when) {
  const bytes = Utilities.base64Decode(base64);
  const safeName = String(applicantName || 'अर्जदार')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const stamp = Utilities.formatDate(when, 'Asia/Kolkata', 'dd-MM-yyyy');
  const fileName = appNo + ' - ' + safeName + ' - रक्त सहाय्य अर्ज - ' + stamp + '.pdf';
  const blob = Utilities.newBlob(bytes, 'application/pdf', fileName);
  return getPdfFolder().createFile(blob).getUrl();
}

function getPdfFolder() {
  if (PDF_FOLDER_ID) return DriveApp.getFolderById(PDF_FOLDER_ID);
  const found = DriveApp.getFoldersByName(PDF_FOLDER_NAME);
  return found.hasNext() ? found.next() : DriveApp.createFolder(PDF_FOLDER_NAME);
}

// Uses the tab named config.name in that form's own spreadsheet. On first use,
// the spreadsheet's default empty "Sheet1" is renamed to it.
function getOrCreateSheet(config) {
  const ss = SpreadsheetApp.openById(config.spreadsheetId);
  let sheet = ss.getSheetByName(config.name);
  if (!sheet) {
    const sheets = ss.getSheets();
    const blankFirst = sheets.length === 1 && sheets[0].getLastRow() === 0;
    sheet = blankFirst ? sheets[0].setName(config.name) : ss.insertSheet(config.name);
    const headers = config.columns.map(([, label]) => label);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
