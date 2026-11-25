import crypto from 'crypto';
import { NextResponse } from 'next/server';

// Public endpoint for the website's volunteer and blood-request forms.
// Validates the fields and forwards them to the Google Apps Script web app
// that writes to the trust's Google Sheets / Drive (see README-GOOGLE-SHEETS.md).
//
//   GET  ?next=blood                        → { next }    number the next blood application will get
//   POST { type: 'volunteer', data }        → row in the volunteer sheet
//   POST { type: 'blood', data }            → numbered row; → { appNo, token }
//   POST { type: 'bloodPdf', appNo, token, applicantName, pdf }
//                                           → PDF saved to Drive + linked from that row

const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
// ~3 MB of PDF; keeps the whole request under Vercel's 4.5 MB body limit.
const MAX_PDF_BASE64 = 4_000_000;
const GENDERS = ['पुरुष', 'स्त्री', 'इतर'];
const DOCUMENTS = ['डॉक्टरांचे रक्त मागणीपत्र', 'हॉस्पिटल ॲडमिशन पेपर', 'रुग्णाचे ओळखपत्र'];

// "2026-11-30" -> "30/11/2026"; '' if not a real date.
function ddmmyyyy(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  if (!m) return '';
  const date = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== m[0]) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function intIn(value, min, max) {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function text(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
}

function phone10(value) {
  let p = String(value ?? '').replace(/\D/g, '');
  if (p.length === 12 && p.startsWith('91')) p = p.slice(2);
  else if (p.length === 11 && p.startsWith('0')) p = p.slice(1);
  return p.length === 10 ? p : '';
}

function buildRow(type, d) {
  if (type === 'blood') {
    const altRaw = String(d.altPhone ?? '').replace(/\D/g, '');
    const row = {
      patientName: text(d.patientName, 100),
      age: intIn(d.age, 0, 120),
      gender: GENDERS.includes(d.gender) ? d.gender : '',
      bloodType: BLOOD_TYPES.includes(d.bloodType) ? d.bloodType : '',
      units: intIn(d.units, 1, 50),
      hospital: text(d.hospital, 150),
      doctor: text(d.doctor, 100),
      hospitalAddress: text(d.hospitalAddress, 300),
      requiredDate: ddmmyyyy(d.requiredDate),
      applicantName: text(d.applicantName, 100),
      relation: text(d.relation, 50),
      phone: phone10(d.phone),
      altPhone: altRaw ? phone10(altRaw) : '',
      address: text(d.address, 300),
      reason: text(d.reason, 1000),
      documents: (Array.isArray(d.documents) ? d.documents : [])
        .filter((doc) => DOCUMENTS.includes(doc))
        .join(', '),
      declaration: d.declaration === true ? 'होय' : '',
      signature: text(d.signature, 100),
    };
    const required = [
      'patientName', 'gender', 'bloodType', 'hospital', 'hospitalAddress', 'requiredDate',
      'applicantName', 'relation', 'phone', 'address', 'reason', 'declaration', 'signature',
    ];
    const ok =
      required.every((k) => row[k]) &&
      row.age !== null &&
      row.units !== null &&
      (!altRaw || row.altPhone);
    if (!ok) return null;

    // The full application lives in the PDF; the sheet only keeps these columns.
    return {
      applicantName: row.applicantName,
      phone: row.phone,
      bloodType: row.bloodType,
      units: row.units,
      address: row.address,
      age: row.age,
    };
  }

  if (type === 'volunteer') {
    const row = {
      name: text(d.name, 100),
      phone: phone10(d.phone),
      email: text(d.email, 120),
      city: text(d.city, 100),
      profession: text(d.profession, 100),
      message: text(d.message, 1000),
    };
    return row.name && row.phone && row.city ? row : null;
  }

  return null;
}

// Proves a bloodPdf upload belongs to the application this browser just submitted.
function pdfToken(appNo, secret) {
  return crypto.createHmac('sha256', secret).update('bloodPdf:' + appNo).digest('hex');
}

function tokenMatches(token, appNo, secret) {
  const expected = Buffer.from(pdfToken(appNo, secret));
  const given = Buffer.from(String(token || ''));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function webhookConfig() {
  const url = process.env.SHEETS_WEBHOOK_URL;
  const secret = process.env.SHEETS_WEBHOOK_SECRET;
  if (!url || !secret) {
    console.error('submit: SHEETS_WEBHOOK_URL / SHEETS_WEBHOOK_SECRET not configured');
    return null;
  }
  return { url, secret };
}

// Sends one request to the Apps Script web app. Returns its JSON reply, or null on failure.
async function callSheet(cfg, payload) {
  try {
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: cfg.secret, ...payload }),
      redirect: 'follow',
      cache: 'no-store',
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result?.ok) {
      console.error('submit: sheet webhook failed', res.status, result);
      return null;
    }
    return result;
  } catch (err) {
    console.error('submit: sheet webhook error', err);
    return null;
  }
}

const notConfigured = () => NextResponse.json({ ok: false, error: 'not configured' }, { status: 503 });
const sheetError = () => NextResponse.json({ ok: false, error: 'sheet error' }, { status: 502 });

export async function GET(request) {
  if (new URL(request.url).searchParams.get('next') !== 'blood') {
    return NextResponse.json({ ok: false, error: 'invalid request' }, { status: 400 });
  }
  const cfg = webhookConfig();
  if (!cfg) return notConfigured();
  const result = await callSheet(cfg, { type: 'blood', action: 'nextNo' });
  if (!result) return sheetError();
  return NextResponse.json(
    { ok: true, next: String(result.next || '') },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid json' }, { status: 400 });
  }

  const type = String(body?.type || '');

  if (type === 'bloodPdf') return attachBloodPdf(body);

  const row = buildRow(type, body?.data || {});
  if (!row) {
    return NextResponse.json({ ok: false, error: 'invalid fields' }, { status: 400 });
  }

  const cfg = webhookConfig();
  if (!cfg) return notConfigured();
  const result = await callSheet(cfg, { type, data: row });
  if (!result) return sheetError();

  if (type === 'blood') {
    const appNo = String(result.appNo || '');
    return NextResponse.json({ ok: true, appNo, token: appNo ? pdfToken(appNo, cfg.secret) : '' });
  }
  return NextResponse.json({ ok: true });
}

async function attachBloodPdf(body) {
  const appNo = String(body?.appNo || '');
  const pdf = String(body?.pdf || '');
  const applicantName = text(body?.applicantName, 100);
  const looksLikePdf = pdf.startsWith('JVBERi0') && /^[A-Za-z0-9+/]+={0,2}$/.test(pdf);
  if (!/^\d{4,6}$/.test(appNo) || !looksLikePdf || pdf.length > MAX_PDF_BASE64) {
    return NextResponse.json({ ok: false, error: 'invalid pdf' }, { status: 400 });
  }

  const cfg = webhookConfig();
  if (!cfg) return notConfigured();
  if (!tokenMatches(body?.token, appNo, cfg.secret)) {
    return NextResponse.json({ ok: false, error: 'invalid token' }, { status: 403 });
  }

  const result = await callSheet(cfg, {
    type: 'blood',
    action: 'attachPdf',
    data: { appNo, applicantName },
    pdf,
  });
  if (!result) return sheetError();
  return NextResponse.json({ ok: true });
}
