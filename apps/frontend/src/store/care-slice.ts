import { IAPIResponse } from "@/types";
import {
  CareRecordInput,
  CareRecordKind,
  CareRecordOf,
  DoseStatus,
  GoalStatus,
  IAgencyReport,
  ICareActivity,
  ICareAlert,
  ICareDashboard,
  ICareRecord,
  ICodeDelivery,
  IConsent,
  ILocation,
  IMedication,
  IMedicationDose,
  IMedicationInput,
  IMedicationSlot,
  IMyDay,
  IPage,
  IPatient,
  IPatientDocument,
  IPatientInput,
  IPatientProgress,
  IPatientRef,
  IStaff,
  IStaffInput,
  IStaffRef,
  IVisit,
  StaffAvailability,
} from "@/types/care";
import { baseApi } from "@/store/api-slice";
import { TagTypes } from "@/store/tags";
import { buildQueryString } from "@/lib/utils";

const query = (url: string, params: object = {}) => {
  const queryString = buildQueryString(params);
  return queryString ? `${url}?${queryString}` : url;
};

// Lists that the manager watches live refetch on this interval.
export const LIVE_POLL_MS = 15000;

export const careApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    // Dashboards
    getCareDashboard: builder.query<IAPIResponse<ICareDashboard>, void>({
      query: () => "/care/dashboard",
      providesTags: [
        TagTypes.CARE_VISITS,
        TagTypes.CARE_ALERTS,
        TagTypes.CARE_RECORDS,
        TagTypes.CARE_STAFF,
      ],
    }),
    getMyDay: builder.query<IAPIResponse<IMyDay>, void>({
      query: () => "/care/my-day",
      providesTags: [
        TagTypes.CARE_VISITS,
        TagTypes.CARE_RECORDS,
        TagTypes.CARE_MEDICATIONS,
        TagTypes.CARE_PATIENTS,
      ],
    }),

    // Patients
    getPatients: builder.query<
      IAPIResponse<IPage<IPatient>>,
      { status?: string; search?: string; page?: number; limit?: number }
    >({
      query: (params) => query("/care/patients", params),
      providesTags: [TagTypes.CARE_PATIENTS],
    }),
    getPatientNames: builder.query<IAPIResponse<IPatientRef[]>, void>({
      query: () => "/care/patient-names",
      providesTags: [TagTypes.CARE_PATIENTS],
    }),
    getPatient: builder.query<IAPIResponse<IPatient>, string>({
      query: (id) => `/care/patients/${id}`,
      providesTags: [TagTypes.CARE_PATIENTS],
    }),
    registerPatient: builder.mutation<IAPIResponse<IPatient>, IPatientInput>({
      query: (body) => ({ url: "/care/patients", method: "POST", body }),
      invalidatesTags: [TagTypes.CARE_PATIENTS, TagTypes.CARE_ACTIVITY],
    }),
    updatePatient: builder.mutation<
      IAPIResponse<IPatient>,
      { id: string } & Partial<IPatientInput>
    >({
      query: ({ id, ...body }) => ({
        url: `/care/patients/${id}`,
        method: "PUT",
        body,
      }),
      invalidatesTags: [
        TagTypes.CARE_PATIENTS,
        TagTypes.CARE_MEDICATIONS,
        TagTypes.CARE_ACTIVITY,
      ],
    }),
    dischargePatient: builder.mutation<
      IAPIResponse<IPatient>,
      { id: string; reason: string; summary?: string }
    >({
      query: ({ id, ...body }) => ({
        url: `/care/patients/${id}/discharge`,
        method: "POST",
        body,
      }),
      invalidatesTags: [
        TagTypes.CARE_PATIENTS,
        TagTypes.CARE_VISITS,
        TagTypes.CARE_MEDICATIONS,
        TagTypes.CARE_ACTIVITY,
      ],
    }),
    readmitPatient: builder.mutation<IAPIResponse<IPatient>, string>({
      query: (id) => ({ url: `/care/patients/${id}/readmit`, method: "POST" }),
      invalidatesTags: [TagTypes.CARE_PATIENTS, TagTypes.CARE_ACTIVITY],
    }),
    setPatientAssignments: builder.mutation<
      IAPIResponse<IPatient>,
      { id: string; staffIds: string[] }
    >({
      query: ({ id, ...body }) => ({
        url: `/care/patients/${id}/assignments`,
        method: "PUT",
        body,
      }),
      invalidatesTags: [
        TagTypes.CARE_PATIENTS,
        TagTypes.CARE_STAFF,
        TagTypes.CARE_ACTIVITY,
      ],
    }),
    getPatientProgress: builder.query<
      IAPIResponse<IPatientProgress>,
      { id: string; from?: string; to?: string }
    >({
      query: ({ id, ...params }) => query(`/care/patients/${id}/progress`, params),
      providesTags: [TagTypes.CARE_RECORDS, TagTypes.CARE_MEDICATIONS],
    }),

    // Clinical records. Pass `kind` to get one section, typed to that kind.
    getPatientRecords: builder.query<
      IAPIResponse<ICareRecord[]>,
      { patientId: string; kind?: CareRecordKind; limit?: number }
    >({
      query: ({ patientId, ...params }) =>
        query(`/care/patients/${patientId}/records`, params),
      providesTags: [TagTypes.CARE_RECORDS],
    }),
    // Incidents and handovers across every patient the user may see.
    getRecords: builder.query<
      IAPIResponse<IPage<ICareRecord>>,
      {
        kind: "incident" | "handover";
        status?: string;
        from?: string;
        to?: string;
        page?: number;
        limit?: number;
      }
    >({
      query: (params) => query("/care/records", params),
      providesTags: [TagTypes.CARE_RECORDS],
    }),
    createRecord: builder.mutation<
      IAPIResponse<ICareRecord>,
      { patientId: string } & CareRecordInput
    >({
      query: ({ patientId, ...body }) => ({
        url: `/care/patients/${patientId}/records`,
        method: "POST",
        body,
      }),
      invalidatesTags: [
        TagTypes.CARE_RECORDS,
        TagTypes.CARE_ALERTS,
        TagTypes.CARE_ACTIVITY,
      ],
    }),
    updateCarePlan: builder.mutation<
      IAPIResponse<CareRecordOf<"care_plan">>,
      { id: string; goals?: Array<{ _id: string; status: GoalStatus }>; end?: boolean }
    >({
      query: ({ id, ...body }) => ({
        url: `/care/records/${id}/care-plan`,
        method: "PATCH",
        body,
      }),
      invalidatesTags: [TagTypes.CARE_RECORDS, TagTypes.CARE_ACTIVITY],
    }),
    reviewIncident: builder.mutation<
      IAPIResponse<CareRecordOf<"incident">>,
      { id: string; notes: string }
    >({
      query: ({ id, ...body }) => ({
        url: `/care/records/${id}/review`,
        method: "POST",
        body,
      }),
      invalidatesTags: [TagTypes.CARE_RECORDS, TagTypes.CARE_ACTIVITY],
    }),
    acknowledgeHandover: builder.mutation<
      IAPIResponse<CareRecordOf<"handover">>,
      string
    >({
      query: (id) => ({ url: `/care/records/${id}/acknowledge`, method: "POST" }),
      invalidatesTags: [TagTypes.CARE_RECORDS, TagTypes.CARE_ACTIVITY],
    }),

    // Medications
    getMedications: builder.query<IAPIResponse<IMedication[]>, string>({
      query: (patientId) => `/care/patients/${patientId}/medications`,
      providesTags: [TagTypes.CARE_MEDICATIONS],
    }),
    // Fails with status 409 and data.allergyClash when the medication clashes
    // with a recorded allergy; send again with allergyOverrideReason to go ahead.
    addMedication: builder.mutation<
      IAPIResponse<IMedication>,
      { patientId: string } & IMedicationInput
    >({
      query: ({ patientId, ...body }) => ({
        url: `/care/patients/${patientId}/medications`,
        method: "POST",
        body,
      }),
      invalidatesTags: [TagTypes.CARE_MEDICATIONS, TagTypes.CARE_ACTIVITY],
    }),
    stopMedication: builder.mutation<
      IAPIResponse<IMedication>,
      { id: string; reason: string }
    >({
      query: ({ id, ...body }) => ({
        url: `/care/medications/${id}/stop`,
        method: "PATCH",
        body,
      }),
      invalidatesTags: [TagTypes.CARE_MEDICATIONS, TagTypes.CARE_ACTIVITY],
    }),
    getMedicationSchedule: builder.query<
      IAPIResponse<{ day: string; slots: IMedicationSlot[] }>,
      { patientId: string; date?: string }
    >({
      query: ({ patientId, ...params }) =>
        query(`/care/patients/${patientId}/medication-schedule`, params),
      providesTags: [TagTypes.CARE_MEDICATIONS],
    }),
    recordDose: builder.mutation<
      IAPIResponse<IMedicationDose>,
      { medicationId: string; scheduledFor: string; status: DoseStatus; note?: string }
    >({
      query: ({ medicationId, ...body }) => ({
        url: `/care/medications/${medicationId}/doses`,
        method: "POST",
        body,
      }),
      invalidatesTags: [
        TagTypes.CARE_MEDICATIONS,
        TagTypes.CARE_ALERTS,
        TagTypes.CARE_ACTIVITY,
      ],
    }),

    // Documents and consent forms
    getDocuments: builder.query<IAPIResponse<IPatientDocument[]>, string>({
      query: (patientId) => `/care/patients/${patientId}/documents`,
      providesTags: [TagTypes.CARE_DOCUMENTS],
    }),
    // body: FormData with `file`, `category`, and optionally `title` and `note`.
    uploadDocument: builder.mutation<
      IAPIResponse<IPatientDocument>,
      { patientId: string; body: FormData }
    >({
      query: ({ patientId, body }) => ({
        url: `/care/patients/${patientId}/documents`,
        method: "POST",
        body,
      }),
      invalidatesTags: [TagTypes.CARE_DOCUMENTS, TagTypes.CARE_ACTIVITY],
    }),
    getConsents: builder.query<IAPIResponse<IConsent[]>, string>({
      query: (patientId) => `/care/patients/${patientId}/consents`,
      providesTags: [TagTypes.CARE_DOCUMENTS],
    }),
    // A signed-on-screen form sends JSON: title, statement, signerName,
    // signerRelationship, signature (PNG data URL). A paper form sends FormData:
    // file, title, signerName, signerRelationship and optionally signedAt.
    recordConsent: builder.mutation<
      IAPIResponse<IConsent>,
      { patientId: string; body: FormData | Record<string, string> }
    >({
      query: ({ patientId, body }) => ({
        url: `/care/patients/${patientId}/consents`,
        method: "POST",
        body,
      }),
      invalidatesTags: [TagTypes.CARE_DOCUMENTS, TagTypes.CARE_ACTIVITY],
    }),

    // Visits. Managers get every visit; other staff get only their own.
    getVisits: builder.query<
      IAPIResponse<IVisit[]>,
      { from?: string; to?: string; staff?: string; patient?: string; status?: string }
    >({
      query: (params) => query("/care/visits", params),
      providesTags: [TagTypes.CARE_VISITS],
    }),
    scheduleVisit: builder.mutation<
      IAPIResponse<IVisit>,
      {
        patient: string;
        staff: string;
        scheduledStart: string;
        scheduledEnd: string;
        purpose?: string;
      }
    >({
      query: (body) => ({ url: "/care/visits", method: "POST", body }),
      invalidatesTags: [
        TagTypes.CARE_VISITS,
        TagTypes.CARE_PATIENTS,
        TagTypes.CARE_ACTIVITY,
      ],
    }),
    // Reschedule, or close with status "cancelled" (+ cancelReason) or
    // "completed" (+ manualNote, for a visit recorded on paper).
    updateVisit: builder.mutation<
      IAPIResponse<IVisit>,
      {
        id: string;
        staff?: string;
        scheduledStart?: string;
        scheduledEnd?: string;
        purpose?: string;
        status?: "cancelled" | "completed";
        cancelReason?: string;
        manualNote?: string;
      }
    >({
      query: ({ id, ...body }) => ({
        url: `/care/visits/${id}`,
        method: "PATCH",
        body,
      }),
      invalidatesTags: [
        TagTypes.CARE_VISITS,
        TagTypes.CARE_ALERTS,
        TagTypes.CARE_ACTIVITY,
      ],
    }),
    sendCheckInCode: builder.mutation<
      IAPIResponse<ICodeDelivery>,
      { id: string; recipient: "patient" | "emergency_contact" }
    >({
      query: ({ id, ...body }) => ({
        url: `/care/visits/${id}/check-in/code`,
        method: "POST",
        body,
      }),
    }),
    // Send `code`, or leave it out and send `location` to check in by GPS.
    checkInVisit: builder.mutation<
      IAPIResponse<IVisit>,
      { id: string; code?: string; location?: ILocation; codeFailureReason?: string }
    >({
      query: ({ id, ...body }) => ({
        url: `/care/visits/${id}/check-in`,
        method: "POST",
        body,
      }),
      invalidatesTags: [TagTypes.CARE_VISITS, TagTypes.CARE_ACTIVITY],
    }),
    checkOutVisit: builder.mutation<
      IAPIResponse<IVisit>,
      {
        id: string;
        location?: ILocation;
        locationError?: string;
        signature: string;
        signerName: string;
        signerRelationship: string;
      }
    >({
      query: ({ id, ...body }) => ({
        url: `/care/visits/${id}/check-out`,
        method: "POST",
        body,
      }),
      invalidatesTags: [TagTypes.CARE_VISITS, TagTypes.CARE_ACTIVITY],
    }),

    // Staff
    getStaff: builder.query<IAPIResponse<IStaff[]>, void>({
      query: () => "/care/staff",
      providesTags: [TagTypes.CARE_STAFF],
    }),
    // Nurses and caregivers, for assigning to patients and visits.
    getAssignableStaff: builder.query<IAPIResponse<IStaffRef[]>, void>({
      query: () => "/care/staff/assignable",
      providesTags: [TagTypes.CARE_STAFF],
    }),
    addStaff: builder.mutation<IAPIResponse<IStaff>, IStaffInput>({
      query: (body) => ({ url: "/care/staff", method: "POST", body }),
      invalidatesTags: [TagTypes.CARE_STAFF, TagTypes.CARE_ACTIVITY],
    }),
    updateStaff: builder.mutation<
      IAPIResponse<IStaff>,
      { id: string } & Partial<IStaffInput>
    >({
      query: ({ id, ...body }) => ({
        url: `/care/staff/${id}`,
        method: "PUT",
        body,
      }),
      invalidatesTags: [
        TagTypes.CARE_STAFF,
        TagTypes.CARE_ALERTS,
        TagTypes.CARE_ACTIVITY,
      ],
    }),
    // Staff can set their own; managers can set anyone's. The answer says how
    // many upcoming visits now need another staff member.
    setStaffAvailability: builder.mutation<
      IAPIResponse<{ availability: StaffAvailability; upcomingVisits: number }>,
      { id: string; availability: StaffAvailability; note?: string; leaveUntil?: string | null }
    >({
      query: ({ id, ...body }) => ({
        url: `/care/staff/${id}/availability`,
        method: "PATCH",
        body,
      }),
      invalidatesTags: [TagTypes.CARE_STAFF, TagTypes.AUTH, TagTypes.CARE_ACTIVITY],
    }),
    signOutStaff: builder.mutation<IAPIResponse<{ devices: number }>, string>({
      query: (id) => ({ url: `/care/staff/${id}/sign-out`, method: "POST" }),
      invalidatesTags: [TagTypes.CARE_STAFF, TagTypes.CARE_ACTIVITY],
    }),

    // Manager alerts
    getCareAlerts: builder.query<
      IAPIResponse<IPage<ICareAlert> & { activeCount: number }>,
      { status?: string; type?: string; page?: number; limit?: number }
    >({
      query: (params) => query("/care/alerts", params),
      providesTags: [TagTypes.CARE_ALERTS],
    }),
    acknowledgeCareAlert: builder.mutation<IAPIResponse<ICareAlert>, string>({
      query: (id) => ({ url: `/care/alerts/${id}/acknowledge`, method: "PATCH" }),
      invalidatesTags: [TagTypes.CARE_ALERTS],
    }),

    // Activity log
    getCareActivity: builder.query<
      IAPIResponse<IPage<ICareActivity>>,
      {
        staff?: string;
        patient?: string;
        action?: "view" | "create" | "update" | "sign_in";
        from?: string;
        to?: string;
        search?: string;
        page?: number;
        limit?: number;
      }
    >({
      query: (params) => query("/care/activity", params),
      providesTags: [TagTypes.CARE_ACTIVITY],
    }),

    // Reports. from and to are days, "YYYY-MM-DD"; the last 30 days by default.
    getAgencyReport: builder.query<
      IAPIResponse<IAgencyReport>,
      { from?: string; to?: string }
    >({
      query: (params) => query("/care/reports", params),
      providesTags: [TagTypes.CARE_RECORDS, TagTypes.CARE_VISITS],
    }),
  }),
});

export const {
  useGetCareDashboardQuery,
  useGetMyDayQuery,
  useGetPatientsQuery,
  useGetPatientNamesQuery,
  useGetPatientQuery,
  useRegisterPatientMutation,
  useUpdatePatientMutation,
  useDischargePatientMutation,
  useReadmitPatientMutation,
  useSetPatientAssignmentsMutation,
  useGetPatientProgressQuery,
  useGetPatientRecordsQuery,
  useGetRecordsQuery,
  useCreateRecordMutation,
  useUpdateCarePlanMutation,
  useReviewIncidentMutation,
  useAcknowledgeHandoverMutation,
  useGetMedicationsQuery,
  useAddMedicationMutation,
  useStopMedicationMutation,
  useGetMedicationScheduleQuery,
  useRecordDoseMutation,
  useGetDocumentsQuery,
  useUploadDocumentMutation,
  useGetConsentsQuery,
  useRecordConsentMutation,
  useGetVisitsQuery,
  useScheduleVisitMutation,
  useUpdateVisitMutation,
  useSendCheckInCodeMutation,
  useCheckInVisitMutation,
  useCheckOutVisitMutation,
  useGetStaffQuery,
  useGetAssignableStaffQuery,
  useAddStaffMutation,
  useUpdateStaffMutation,
  useSetStaffAvailabilityMutation,
  useSignOutStaffMutation,
  useGetCareAlertsQuery,
  useAcknowledgeCareAlertMutation,
  useGetCareActivityQuery,
  useGetAgencyReportQuery,
} = careApi;
