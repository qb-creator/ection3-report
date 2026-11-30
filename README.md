# Section 3 and M/WBE quarterly report form

Public form for Byrdson Services contractors. Replaces the Jotform.

## How it works

1. The contractor fills in the form (Spanish or English).
2. `api/session.js` asks n8n to open Google Drive upload sessions. n8n finds or creates the folders:
   `PRDOH Quarterly Report / Quarter_X_YYYY / Contractor Name`
3. The browser sends each PDF straight to Google Drive. No file passes through Vercel.
4. `api/submit.js` creates the Quickbase record in "Section 3 Reports" with links to the Drive folder and files.

The Quickbase token lives only in Vercel environment variables. The public never touches Quickbase.

## Parts outside this repo

| Part | Where |
|---|---|
| n8n workflow | "Section 3 Report - Drive Upload Session" (`maQbysdiDeSdcTcm`), webhook `/webhook/section3-drive-session`, Drive credential "Byrdson KTO Drive" |
| Drive root folder | PRDOH Quarterly Report (`1aOrv78y-y4AILLd7dgcCRehXNppsm5Zm`), set inside the n8n workflow |

## Vercel settings

No build step and no storage add-on.

| Variable | Value |
|---|---|
| `QB_REALM` | Optional. Defaults to `byrdsonservices.quickbase.com` |
| `QB_USER_TOKEN` | Quickbase user token with add, modify and view on the table |
| `QB_TABLE_ID` | Optional. Defaults to `bwiriq29p` (Section 3 Reports) |
| `N8N_SESSION_URL` | Optional. Only if the n8n webhook address changes |

Redeploy after changing environment variables.

## Quickbase table

`lib/schema.js` is the one list of fields. The app finds fields by label, so do not rename them in Quickbase without changing that file.

To create the table (safe to re-run, it only adds what is missing):

```
QB_REALM=byrdsonservices.quickbase.com QB_USER_TOKEN=... QB_APP_ID=buskqh26r npm run setup:quickbase
```

## Personal links

`/?n=Contractor%20Name&v=<vendor record id>&c=<link code>` prefills the contractor name and stores the vendor record ID and code on the report. Add `&lang=en` to open in English.

## Staff app (/admin)

`/admin` is the staff view of every submission, grouped by year and quarter. It is opened from Quickbase only.

- **Sign-in:** the Quickbase page `Section3_Quarterly_Reports.html` (app `buskqh26r`) asks Quickbase for a 5-minute temporary token for the Section 3 Reports table and opens `/admin/#pass=...`. `api/admin.js?a=login` checks that token with Quickbase and sets a 10-hour session cookie. No pass, no entry.
- **Google step (optional):** set `GOOGLE_CLIENT_ID` in Vercel (a Google OAuth web client whose authorized JavaScript origin is the site address) and staff must also sign in with an `@byrdsonservices.com` Google account. `GOOGLE_DOMAIN` overrides the domain. Without the variable the app runs on the Quickbase pass alone.
- **Look:** Byrdson house theme, the same as the public form and the other Byrdson apps: navy `#1F3864` header with a red `#C8102E` rule, red action buttons, Geist font, logo and favicons in `public/img/`.
- **One function:** `api/admin.js` handles every staff action (`?a=periods`, `period`, `sign`, `upload_links`, `doc_save`, `cases`, ...).
- **Quarter view:** subcontractor submissions grouped by name, and a five-item document checklist.
- **Merge:** the browser downloads the latest submission of each subcontractor, merges it with pdf-lib (`public/vendor/`), and saves the PDF to `Quarter_X_YYYY/_Reporte Trimestral`.
- **Case Progress:** the case list comes from Canopy - Construction (`buskqh3ge`): goal not blank, status not Inactive or On Hold, Project Complete only when the goal was updated inside the quarter. Staff add or delete cases and upload one photo per case (saved to `Quarter_X_YYYY/_Case Progress Photos`), then generate the PDF.
- **Downloads:** files are read back through n8n workflow `qi4sUUTvEA09J3Zw` (`/webhook/section3-drive-file`). n8n asks `api/admin.js?a=verify` to confirm a signed 20-minute pass before sending a file.
- **Quickbase tables:** Section 3 Quarter Documents `bwirm9zew`, Section 3 Case Progress `bwirnaerh` (IDs in `lib/schema.js`).
- The Quickbase token in Vercel needs read access to Canopy - Construction and add/modify access to the three Section 3 tables.

## Notes

- Each upload box takes up to 10 files (PDF, JPG or PNG). The signature is drawn on the page and saved to the same Drive folder as a PNG.
- File names in Drive: `Autocertificacion_Negocio_<date>`, `Autocertificaciones_Trabajadores_<date>`, `Reporte_Horas_<date>`, `Firma_Representante_<date>`. When a box has more than one file, `_1`, `_2`, ... is added.
- In Quickbase each link field shows the first file of that box. "Files Uploaded" lists every file. "Signature" links to the signature image.
- The blank forms contractors download are in `public/forms/`.
- The Drive folder name comes from the contractor name as typed. Two spellings of one contractor make two folders, so send personal links where possible.
- If Quickbase is down or not configured, the files still land in Drive and the contractor is told not to upload again.
