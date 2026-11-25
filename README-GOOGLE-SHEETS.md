# Form submissions → Google Sheets

Every time someone submits a form on the website, a row is added to a Google
Sheet. Each form has its **own separate Google Sheets file**:

| Google Sheets file | Columns |
|---|---|
| **Blood requests** (`/blood-request` page) | **अर्ज क्रमांक** (0001, 0002, …) · दिनांक व वेळ · अर्जदाराचे नाव · संपर्क क्रमांक · रक्तगट · युनिट · ठिकाण / पत्ता · रुग्णाचे वय · **अर्ज (PDF)** — a "PDF उघडा" link |
| **Volunteers** (स्वयंसेवक नोंदणी form) | दिनांक व वेळ · नाव · मोबाईल · ईमेल · शहर · व्यवसाय · संदेश |

**Application numbers.** Every blood request gets the next number — 0001,
0002, 0003, … The form shows the upcoming number as soon as it opens; the real
number is assigned the moment the application is submitted and appears on the
PDF, in the Sheet, in the file name and on the applicant's confirmation screen.
The counter is stored inside the script (Script Properties), so numbers never
repeat even if rows are deleted. The first time the script runs it continues
after any rows already in the Sheet. To restart numbering, in the script editor
open **Project Settings → Script Properties** and delete `lastAppNo:blood`
(numbering then continues after the rows currently in the Sheet).

**Blood request PDFs.** The complete application (patient, hospital, applicant,
reason, documents, declaration and signature) is saved as a **PDF of the filled-in
application form**, in the same layout as the trust's paper form (including a
blank "कार्यालयीन वापरासाठी" section for the office). The PDF is made in the
applicant's browser, saved to Google Drive in the folder
**`Aapulki – Blood Request Forms`** (created automatically), named
`<अर्ज क्रमांक> - <applicant name> - रक्त सहाय्य अर्ज - <date>.pdf`, and linked from the
Sheet row. The applicant can also download their own copy, and then sends the
application on WhatsApp with one tap.

> **Already tested with an older version of the script?** The headings are
> written only once, on the first submission. If the Blood Requests sheet
> already has old headings, delete that tab (or clear it) so the new headings
> get created on the next submission.

Because they are separate files, each can be shared with a different set of
people (e.g. the blood team sees only blood requests).

How it works: website form → `/api/submit` (checks the fields) → one Google
Apps Script web app → new row in the matching Sheet (+ PDF in Drive for blood
requests). No Google API keys are stored on the website — only the web app URL
and a shared secret.

## One-time setup (about 10 minutes)

Do this while signed in to the Google account that should own the data
(ideally the trust's account).

1. **Create the two Sheets.** Go to <https://sheets.new> twice:
   - name one `Aapulki – Blood Requests`
   - name the other `Aapulki – Volunteers`

   Leave them empty — headings are added automatically on the first
   submission.

2. **Copy each Sheet's ID.** It's the long part of the Sheet's address:
   `https://docs.google.com/spreadsheets/d/`**`1AbC…xyz`**`/edit`.
   Note down both IDs.

3. **Create the script.** Go to <https://script.google.com> → **New project**.
   Name it `Aapulki – Website Forms`. Delete whatever is in `Code.gs`, paste
   the full contents of
   [`scripts/google-sheets/Code.gs`](scripts/google-sheets/Code.gs), then fill
   in the three lines at the top:
   ```js
   const SECRET = '<a long random string>';
   const BLOOD_SPREADSHEET_ID = '<ID of the Blood Requests sheet>';
   const VOLUNTEER_SPREADSHEET_ID = '<ID of the Volunteers sheet>';
   ```
   For the secret, run `openssl rand -hex 24`, or type 30+ random characters.
   Keep a copy — you need it in step 6. Click **Save**.

4. **Deploy.** Click **Deploy → New deployment** → gear icon → **Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone**

   Click **Deploy**, then **Authorize access** and allow it (Google shows an
   "unverified app" warning because it's your own script — click
   **Advanced → Go to … (unsafe)**). It asks for access to **Google Sheets and
   Google Drive** — Drive is needed to save the blood request PDFs.

5. **Copy the Web app URL** (looks like
   `https://script.google.com/macros/s/AKfy…/exec`).

6. **Add two environment variables** in Vercel → Project → **Settings →
   Environment Variables** (and in `.env.local` for local dev):
   ```
   SHEETS_WEBHOOK_URL    = <the URL from step 5>
   SHEETS_WEBHOOK_SECRET = <the same secret from step 3>
   ```
   Then **redeploy** the site so it picks them up.

7. **Test.** Submit both forms on the live site. The blood request should
   appear only in the Blood Requests sheet, and the volunteer only in the
   Volunteers sheet. Delete the test rows afterwards.

## Notes

- **"Anyone" access is safe here:** the script rejects any request that
  doesn't carry the secret, and the secret lives only on the server — it's
  never sent to visitors' browsers.
- **Changing the script later:** after editing `Code.gs`, use **Deploy →
  Manage deployments → ✏️ Edit → Version: New version → Deploy**. This keeps
  the same URL. ("New deployment" would create a new URL you'd have to put
  in Vercel again.)
- **Updating from an older version of this script:** paste the new code, then
  **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**.
  Because the script now also uses Google Drive, Google asks you to
  **authorize again** — allow it, or PDFs won't be saved.
- **Sharing the PDFs:** the PDFs are private to the account that owns the
  script. People you share the Blood Requests Sheet with also need access to
  the `Aapulki – Blood Request Forms` Drive folder (share the folder once —
  new PDFs inherit it) to open the "PDF उघडा" links. Don't make the folder
  public: the forms contain patients' medical and contact details.
- **Using a different Drive folder:** put its ID in `PDF_FOLDER_ID` at the
  top of the script (the part after `/folders/` in the folder's address).
- **Sharing the data:** share each Sheet as you'd share any Google Sheet.
  They hold people's names and phone numbers — share only with those who
  need them. People you share a Sheet with do **not** need access to the
  script.
- **Moving to a new Sheet:** just change the ID in the script and publish a
  new version (see above).
- **If rows aren't appearing:** check Vercel → project → **Logs** for
  `submit:` errors. `not configured` means the env vars are missing;
  `sheet error` usually means the secret doesn't match, a spreadsheet ID is
  wrong, or the deployment isn't set to "Anyone".
