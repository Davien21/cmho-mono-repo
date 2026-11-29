import mongoose from "mongoose";
import { actorSchema } from "../patients/patients.model";
import { IActor } from "../patients/patients.types";

const { Schema, model } = mongoose;

export const CARE_RECORD_KINDS = [
  "assessment",
  "care_plan",
  "nursing_note",
  "checklist",
  "handover",
  "incident",
] as const;

export type CareRecordKind = (typeof CARE_RECORD_KINDS)[number];

export interface ICareRecord {
  _id: mongoose.Types.ObjectId;
  kind: CareRecordKind;
  patient: mongoose.Types.ObjectId;
  visit?: mongoose.Types.ObjectId | null;
  // When the care happened. createdAt is when it was entered in the portal.
  occurredAt: Date;
  isLateEntry: boolean;
  lateReason?: string;
  author: IActor & { role: string };
  createdAt: Date;
  updatedAt: Date;
  [field: string]: any;
}

const authorSchema = new Schema(
  {
    id: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, trim: true },
    role: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const vitalsSchema = new Schema(
  {
    temperature: Number,
    pulse: Number,
    respiratoryRate: Number,
    systolic: Number,
    diastolic: Number,
    oxygenSaturation: Number,
    bloodGlucose: Number,
  },
  { _id: false }
);

const careRecordSchema = new Schema<ICareRecord>(
  {
    patient: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    visit: { type: Schema.Types.ObjectId, ref: "Visit", default: null },
    occurredAt: { type: Date, required: true },
    isLateEntry: { type: Boolean, default: false },
    lateReason: { type: String, trim: true },
    author: { type: authorSchema, required: true },
  },
  { timestamps: true, collection: "care_records", discriminatorKey: "kind" }
);

careRecordSchema.index({ patient: 1, kind: 1, occurredAt: -1 });
careRecordSchema.index({ kind: 1, createdAt: -1 });
careRecordSchema.index({ "author.id": 1, createdAt: -1 });

const CareRecord = model<ICareRecord>("CareRecord", careRecordSchema);

const riskLevel = { type: String, enum: ["low", "medium", "high"] };

CareRecord.discriminator(
  "assessment",
  new Schema({
    assessmentType: {
      type: String,
      enum: ["initial", "review"],
      required: true,
    },
    generalCondition: { type: String, required: true, trim: true },
    vitals: vitalsSchema,
    painScore: { type: Number, min: 0, max: 10 },
    mobility: {
      type: String,
      enum: ["independent", "needs_assistance", "bedbound"],
    },
    mentalState: {
      type: String,
      enum: ["alert", "confused", "drowsy", "unresponsive"],
    },
    skinCondition: { type: String, trim: true },
    nutrition: { type: String, trim: true },
    fallRisk: riskLevel,
    pressureSoreRisk: riskLevel,
    summary: { type: String, trim: true },
    nextReviewDate: { type: Date, default: null },
  })
);

CareRecord.discriminator(
  "care_plan",
  new Schema({
    goals: [
      new Schema({
        description: { type: String, required: true, trim: true },
        targetDate: { type: Date, default: null },
        status: {
          type: String,
          enum: ["in_progress", "achieved", "stopped"],
          default: "in_progress",
        },
      }),
    ],
    interventions: [
      new Schema({
        task: { type: String, required: true, trim: true },
        frequency: { type: String, required: true, trim: true },
        assignedTo: {
          type: String,
          enum: ["nurse", "caregiver"],
          required: true,
        },
      }),
    ],
    notes: { type: String, trim: true },
    reviewDate: { type: Date, default: null },
    planStatus: { type: String, enum: ["active", "ended"], default: "active" },
    endedAt: { type: Date, default: null },
  })
);

CareRecord.discriminator(
  "nursing_note",
  new Schema({
    careGiven: { type: String, required: true, trim: true },
    vitals: vitalsSchema,
    medicationsGiven: { type: String, trim: true },
    conditionChange: {
      type: String,
      enum: ["no_change", "improved", "deteriorated"],
      default: "no_change",
    },
    conditionNotes: { type: String, trim: true },
  })
);

CareRecord.discriminator(
  "checklist",
  new Schema({
    tasks: [
      new Schema(
        {
          label: { type: String, required: true, trim: true },
          status: {
            type: String,
            enum: ["done", "not_done", "refused", "not_needed"],
            required: true,
          },
          note: { type: String, trim: true },
        },
        { _id: false }
      ),
    ],
    observations: { type: String, trim: true },
  })
);

CareRecord.discriminator(
  "handover",
  new Schema({
    shift: {
      type: String,
      enum: ["morning", "afternoon", "night"],
      required: true,
    },
    updates: { type: String, required: true, trim: true },
    completedTasks: { type: [String], default: [] },
    pendingTasks: { type: [String], default: [] },
    importantNotes: { type: String, trim: true },
    acknowledgedBy: { type: actorSchema, default: null },
    acknowledgedAt: { type: Date, default: null },
  })
);

CareRecord.discriminator(
  "incident",
  new Schema({
    incidentType: {
      type: String,
      enum: ["fall", "medication_error", "injury", "complaint", "other"],
      required: true,
    },
    severity: {
      type: String,
      enum: ["minor", "moderate", "serious"],
      required: true,
    },
    description: { type: String, required: true, trim: true },
    actionTaken: { type: String, trim: true },
    incidentStatus: {
      type: String,
      enum: ["open", "reviewed"],
      default: "open",
    },
    reviewedBy: { type: actorSchema, default: null },
    reviewedAt: { type: Date, default: null },
    reviewNotes: { type: String, trim: true },
  })
);

export default CareRecord;
