export enum CareRole {
  CARE_ADMIN = "CARE_ADMIN",
  CLINICAL_MANAGER = "CLINICAL_MANAGER",
  NURSE = "NURSE",
  CAREGIVER = "CAREGIVER",
}

export interface IActor {
  id: string;
  name: string;
}

export interface IAuthor extends IActor {
  role: string;
}

export interface IPage<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
}

export type StaffAvailability = "available" | "unavailable" | "on_leave";

export interface IStaffProfile {
  address?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  licenceNumber?: string;
  licenceExpiry?: string | null;
  availability: StaffAvailability;
  availabilityNote?: string;
  leaveUntil?: string | null;
}

export interface ISession {
  _id: string;
  admin: string;
  userAgent: string;
  ip: string;
  lastSeenAt: string;
  createdAt: string;
}

export interface IStaff {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  roles: string[];
  isSuperAdmin: boolean;
  status: "active" | "inactive";
  staff?: IStaffProfile;
  activeSessions: ISession[];
  assignedPatients: number;
  createdAt: string;
}

// The short staff shape the API returns inside patients, visits and pickers.
export interface IStaffRef {
  _id: string;
  name: string;
  roles: string[];
  phone?: string;
  status?: string;
  staff?: Pick<IStaffProfile, "availability">;
}

export interface IStaffInput {
  name: string;
  email: string;
  phone: string;
  password?: string;
  role: CareRole;
  address?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  licenceNumber?: string;
  licenceExpiry?: string | null;
  status?: "active" | "inactive";
}

export type PatientStatus = "active" | "discharged";

export interface IPatient {
  _id: string;
  patientNumber: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  dobEstimated: boolean;
  gender: "female" | "male" | "other";
  address: string;
  phone: string;
  emergencyContact: { name: string; relationship: string; phone: string };
  reasonForCare: string;
  hospitalDischarge?: {
    hospital?: string;
    dischargeDate?: string | null;
    diagnosis?: string;
    notes?: string;
  };
  allergies: string[];
  conditions: string[];
  healthNotes?: string;
  status: PatientStatus;
  admittedAt: string;
  discharge?: { at: string; by: IActor; reason: string; summary?: string } | null;
  assignedStaff: Array<{
    staff: IStaffRef;
    assignedAt: string;
    assignedBy: IActor;
  }>;
  createdBy: IActor;
  createdAt: string;
  updatedAt: string;
}

export interface IPatientRef {
  _id: string;
  firstName: string;
  lastName: string;
  patientNumber: string;
  address?: string;
  phone?: string;
  status?: PatientStatus;
}

export interface IPatientInput {
  firstName: string;
  lastName: string;
  dateOfBirth?: string;
  age?: number;
  gender: "female" | "male" | "other";
  address: string;
  phone: string;
  emergencyContact: { name: string; relationship: string; phone: string };
  reasonForCare: string;
  hospitalDischarge?: {
    hospital?: string;
    dischargeDate?: string | null;
    diagnosis?: string;
    notes?: string;
  };
  allergies: string[];
  conditions: string[];
  healthNotes?: string;
}

export interface IVitals {
  temperature?: number;
  pulse?: number;
  respiratoryRate?: number;
  systolic?: number;
  diastolic?: number;
  oxygenSaturation?: number;
  bloodGlucose?: number;
}

export type CareRecordKind =
  | "assessment"
  | "care_plan"
  | "nursing_note"
  | "checklist"
  | "handover"
  | "incident";

interface ICareRecordBase {
  _id: string;
  // A patient id on a patient's own lists; the patient's name on cross-patient lists.
  patient: string | IPatientRef;
  visit?: string | null;
  // When the care happened. createdAt is when it was entered in the portal.
  occurredAt: string;
  isLateEntry: boolean;
  lateReason?: string;
  author: IAuthor;
  createdAt: string;
  updatedAt: string;
}

export type RiskLevel = "low" | "medium" | "high";

export interface IAssessment extends ICareRecordBase {
  kind: "assessment";
  assessmentType: "initial" | "review";
  generalCondition: string;
  vitals?: IVitals;
  painScore?: number;
  mobility?: "independent" | "needs_assistance" | "bedbound";
  mentalState?: "alert" | "confused" | "drowsy" | "unresponsive";
  skinCondition?: string;
  nutrition?: string;
  fallRisk?: RiskLevel;
  pressureSoreRisk?: RiskLevel;
  summary?: string;
  nextReviewDate?: string | null;
}

export type GoalStatus = "in_progress" | "achieved" | "stopped";

export interface ICarePlan extends ICareRecordBase {
  kind: "care_plan";
  goals: Array<{
    _id: string;
    description: string;
    targetDate?: string | null;
    status: GoalStatus;
  }>;
  interventions: Array<{
    _id: string;
    task: string;
    frequency: string;
    assignedTo: "nurse" | "caregiver";
  }>;
  notes?: string;
  reviewDate?: string | null;
  planStatus: "active" | "ended";
  endedAt?: string | null;
}

export interface INursingNote extends ICareRecordBase {
  kind: "nursing_note";
  careGiven: string;
  vitals?: IVitals;
  medicationsGiven?: string;
  conditionChange: "no_change" | "improved" | "deteriorated";
  conditionNotes?: string;
}

export type ChecklistTaskStatus = "done" | "not_done" | "refused" | "not_needed";

export interface IChecklist extends ICareRecordBase {
  kind: "checklist";
  tasks: Array<{ label: string; status: ChecklistTaskStatus; note?: string }>;
  observations?: string;
}

export interface IHandover extends ICareRecordBase {
  kind: "handover";
  shift: "morning" | "afternoon" | "night";
  updates: string;
  completedTasks: string[];
  pendingTasks: string[];
  importantNotes?: string;
  acknowledgedBy?: IActor | null;
  acknowledgedAt?: string | null;
}

export type IncidentType =
  | "fall"
  | "medication_error"
  | "injury"
  | "complaint"
  | "other";

export interface IIncident extends ICareRecordBase {
  kind: "incident";
  incidentType: IncidentType;
  severity: "minor" | "moderate" | "serious";
  description: string;
  actionTaken?: string;
  incidentStatus: "open" | "reviewed";
  reviewedBy?: IActor | null;
  reviewedAt?: string | null;
  reviewNotes?: string;
}

export type ICareRecord =
  | IAssessment
  | ICarePlan
  | INursingNote
  | IChecklist
  | IHandover
  | IIncident;

export type CareRecordOf<K extends CareRecordKind> = Extract<
  ICareRecord,
  { kind: K }
>;

// What a form sends to create a record: the kind's own fields plus the late-entry fields.
export type CareRecordInput<K extends CareRecordKind = CareRecordKind> = {
  kind: K;
  occurredAt?: string;
  isLateEntry?: boolean;
  lateReason?: string;
  visit?: string | null;
} & Record<string, unknown>;

export interface IMedication {
  _id: string;
  patient: string;
  name: string;
  dose: string;
  route: string;
  times: string[];
  startDate: string;
  endDate?: string | null;
  instructions?: string;
  prescribedBy?: string;
  status: "active" | "stopped";
  stoppedAt?: string | null;
  stopReason?: string;
  allergyOverrideReason?: string;
  // The recorded allergy this medication clashes with, if any.
  allergyClash: string | null;
  createdBy: IActor;
  createdAt: string;
}

export interface IMedicationInput {
  name: string;
  dose: string;
  route: string;
  times: string[];
  startDate: string;
  endDate?: string | null;
  instructions?: string;
  prescribedBy?: string;
  allergyOverrideReason?: string;
}

export type DoseStatus = "given" | "missed" | "refused";

export interface IMedicationDose {
  _id: string;
  medication: string;
  patient: string;
  scheduledFor: string;
  status: DoseStatus;
  note?: string;
  recordedBy: IAuthor;
  createdAt: string;
}

export interface IMedicationSlot {
  medication: {
    _id: string;
    name: string;
    dose: string;
    route: string;
    instructions?: string;
  };
  scheduledFor: string;
  state: DoseStatus | "due" | "overdue" | "upcoming";
  dose: IMedicationDose | null;
  patient?: Pick<IPatientRef, "_id" | "firstName" | "lastName">;
}

export interface ILocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
}

export type VisitStatus =
  | "scheduled"
  | "in_progress"
  | "completed"
  | "missed"
  | "cancelled";

export interface IVisit {
  _id: string;
  patient: IPatientRef;
  staff: IStaffRef;
  scheduledStart: string;
  scheduledEnd: string;
  purpose?: string;
  status: VisitStatus;
  cancelReason?: string;
  manualNote?: string;
  checkIn?: {
    at: string;
    method: "code" | "gps";
    location?: ILocation | null;
    codeFailureReason?: string;
  } | null;
  checkOut?: {
    at: string;
    location?: ILocation | null;
    locationError?: string;
    signature: string;
    signerName: string;
    signerRelationship: string;
  } | null;
  // Dashboard only: whether a note or checklist was recorded for the visit.
  documented?: boolean;
  createdBy: IActor;
  createdAt: string;
}

export interface ICodeDelivery {
  channel: "sms" | "email";
  sentTo: string;
  delivered: boolean;
  // Present only on a demo setup with no SMS or email provider connected.
  demoCode?: string;
  recipientName?: string;
}

export interface ITwoStepChallenge extends ICodeDelivery {
  twoStepRequired: true;
  challengeId: string;
}

export type CareAlertType =
  | "abnormal_vitals"
  | "missed_visit"
  | "missed_medication"
  | "overdue_note"
  | "new_incident"
  | "licence_expiring";

export interface ICareAlert {
  _id: string;
  type: CareAlertType;
  severity: "high" | "medium" | "low";
  title: string;
  message: string;
  patient?: IPatientRef | null;
  staff?: { _id: string; name: string } | null;
  status: "active" | "acknowledged";
  acknowledgedBy?: IActor | null;
  acknowledgedAt?: string | null;
  createdAt: string;
}

export interface ICareActivity {
  _id: string;
  type: string;
  module: "care";
  description: string;
  performer: IActor;
  metadata: {
    action?: "view" | "create" | "update" | "sign_in";
    performerRole?: string;
    patientId?: string;
    patientName?: string;
    [key: string]: unknown;
  };
  createdAt: string;
}

export interface IPatientDocument {
  _id: string;
  patient: string;
  category:
    | "discharge_summary"
    | "lab_result"
    | "wound_photo"
    | "consent_form"
    | "other";
  title: string;
  note?: string;
  filename: string;
  mimeType: string;
  size: number;
  uploadedBy: IActor;
  createdAt: string;
}

export interface IConsent {
  _id: string;
  patient: string;
  title: string;
  method: "electronic" | "paper";
  statement?: string;
  signerName: string;
  signerRelationship: string;
  signature?: string;
  document?: Pick<IPatientDocument, "_id" | "title" | "filename" | "mimeType"> | null;
  signedAt: string;
  recordedBy: IActor;
  createdAt: string;
}

export interface ICareDashboard {
  day: string;
  stats: {
    activePatients: number;
    visitsToday: number;
    visitsScheduled: number;
    visitsInProgress: number;
    visitsCompleted: number;
    visitsMissed: number;
    recordsToday: number;
    openIncidents: number;
    activeAlerts: number;
  };
  visits: IVisit[];
  alerts: ICareAlert[];
  activity: ICareActivity[];
  staff: Array<{
    _id: string;
    name: string;
    roles: string[];
    availability: StaffAvailability;
    lastSeenAt: string | null;
    currentVisit: { _id: string; patientName: string; checkedInAt?: string } | null;
  }>;
}

export interface IMyDay {
  day: string;
  visits: IVisit[];
  patients: Array<IPatientRef & { allergies: string[]; reasonForCare: string }>;
  handovers: IHandover[];
  dueMedications: IMedicationSlot[];
}

type Counts<K extends string = string> = Partial<Record<K, number>>;

export interface IAgencyReport {
  from: string;
  to: string;
  patients: {
    active: number;
    admitted: Array<
      IPatientRef & { admittedAt: string; reasonForCare: string }
    >;
    discharged: Array<IPatientRef & { discharge: NonNullable<IPatient["discharge"]> }>;
  };
  visits: {
    total: number;
    byStatus: Counts<VisitStatus>;
    gpsCheckIns: number;
    byStaff: Array<{ name: string; total: number; completed: number; missed: number }>;
  };
  tasks: {
    checklists: number;
    checklistTasks: Array<
      { label: string } & Record<ChecklistTaskStatus, number>
    >;
    medicationDoses: Record<DoseStatus, number>;
  };
  incidents: {
    total: number;
    open: number;
    byType: Counts<IncidentType>;
    bySeverity: Counts;
    list: Array<{
      _id: string;
      occurredAt: string;
      patient: IPatientRef;
      incidentType: IncidentType;
      severity: string;
      incidentStatus: "open" | "reviewed";
      description: string;
      reportedBy: string;
    }>;
  };
  activity: {
    totalRecords: number;
    lateEntries: number;
    byKind: Counts<CareRecordKind>;
    byStaff: Array<{ name: string; role: string; records: number; lateEntries: number }>;
    perDay: Array<{ day: string; count: number }>;
  };
}

export interface IPatientProgress {
  from: string;
  to: string;
  vitals: Array<IVitals & { occurredAt: string; painScore?: number }>;
  assessments: Array<
    Pick<
      IAssessment,
      | "_id"
      | "occurredAt"
      | "assessmentType"
      | "generalCondition"
      | "mobility"
      | "mentalState"
      | "fallRisk"
      | "pressureSoreRisk"
      | "painScore"
      | "author"
    >
  >;
  conditionChanges: Counts<INursingNote["conditionChange"]>;
  goals: ICarePlan["goals"];
  medicationDoses: Record<DoseStatus, number>;
  checklistTasks: Record<ChecklistTaskStatus, number>;
  visits: Counts<VisitStatus>;
  incidents: number;
}
