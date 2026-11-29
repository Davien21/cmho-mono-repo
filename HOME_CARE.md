# Home Care (EMR)

A third app in the CMHO suite, next to Admin Manager and Inventory Manager. Staff
record patient care at home; managers see visits, notes and alerts as they happen.

It lives at `/care` in the frontend and under `/api/v1/care/*` in the API.

## Run it locally

You need MongoDB on `localhost:27017` (the API's development config points there).

```bash
pnpm install
```

The API needs the usual CMHO variables. For home care on its own, placeholder
values are enough for Cloudinary, Paystack and Algolia, because none of them is
used by these screens.

```bash
pnpm --filter @cmho/backend seed:care   # demo staff, patients, a week of records
pnpm --filter @cmho/backend dev         # API on :3001
pnpm --filter @cmho/salary dev          # web app on :3000
```

`seed:care` only replaces home care data and its own demo accounts. It leaves
salary and inventory data alone and refuses to run in production.

The demo sign-ins and their shared password are listed at the top of
`apps/backend/seeds/care.ts`.

## Roles

| Role | Sees | Can do |
| --- | --- | --- |
| Admin | Everything | Everything, including managing other Admins |
| Clinical Manager | Everything | Register and discharge patients, assign staff, schedule visits, review incidents, manage staff, sign staff out remotely |
| Nurse | Assigned patients only | Assessments, care plans, nursing notes, medications, documents, consent forms, plus everything a caregiver can |
| Caregiver (PSW) | Assigned patients only | Daily checklist, shift handover, incident reports, their own visits. No assessments, nursing notes, medications or documents |

An account with only home care roles cannot reach salary or inventory routes
(`middlewares/authentication.ts`).

## Where things are

| Feature | API module (`apps/backend/src/modules`) | Screen (`apps/frontend/src`) |
| --- | --- | --- |
| Two-step login, automatic logout, remote sign-out | `auth`, `sessions`, `staff` | `pages/LoginPage.tsx`, `components/TwoStepCodeForm.tsx`, `pages/modules/care/StaffPage.tsx` |
| Role-based access | `middlewares/authentication.ts`, `utils/care-access.ts` | `lib/care.ts`, `components/care/CarePage.tsx` |
| Activity log | `activity-tracking`, `utils/care-audit.ts` | `pages/modules/care/CareActivityPage.tsx` |
| Patients, discharge, assigned staff | `patients` | `PatientsPage.tsx`, `PatientPage.tsx`, `features/care/patient/OverviewTab.tsx` |
| Documents, photos, consent forms | `patient-documents` | `features/care/patient/DocumentsTab.tsx` |
| Assessments, care plans, nursing notes, checklists, handovers, incidents, late entries | `care-records` | `features/care/patient/*Tab.tsx`, `IncidentsPage.tsx`, `HandoversPage.tsx` |
| Medication schedule and allergy warning | `medications`, `utils/care-clinical.ts` | `features/care/patient/MedicationsTab.tsx` |
| Staff records, availability | `staff` (on the `admins` collection) | `StaffPage.tsx` |
| Visit scheduling, check-in and check-out | `visits` | `VisitsPage.tsx` |
| Manager dashboard, my day | `care-dashboard` | `CareHomePage.tsx` |
| Manager alerts | `care-alerts` | `AlertsPage.tsx` |
| Reports | `care-reports` | `ReportsPage.tsx`, `features/care/patient/ProgressTab.tsx` |

Every clinical record is one document in `care_records`, with a `kind` and that
kind's own fields (Mongoose discriminators in `care-records.model.ts`). Each one
stores who wrote it, when the care happened (`occurredAt`) and when it was
entered (`createdAt`); a gap between the two is what makes it a late entry.

## Before real patients use it

- **Texts.** No SMS provider is connected (`services/messaging.service.ts`). Outside
  production, a code that cannot be delivered is returned to the screen as a demo
  code. In production, visit check-in falls back to GPS and sign-in codes go by email.
- **Email.** Sign-in codes and high-priority alert emails go through Resend when
  `RESEND_API_KEY` and `EMAIL_FROM` are set.
- **Timezone.** Medication times are wall-clock times in `CARE_TIMEZONE`
  (default `Africa/Lagos`).
- **Backups.** The existing nightly backup exports every collection to a GitHub
  repository. Patient records should not go there: point backups for these
  collections somewhere suitable first.
- **Encryption.** Patient data relies on HTTPS and on the database's encryption at
  rest. Nothing is encrypted field by field in the app.
- **Patient files** are stored in the database (GridFS bucket `patient_files`) and
  are only served to signed-in staff with access to that patient.
