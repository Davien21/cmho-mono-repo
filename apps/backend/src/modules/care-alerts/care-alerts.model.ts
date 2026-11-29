import mongoose from "mongoose";
import { actorSchema } from "../patients/patients.model";
import { IActor } from "../patients/patients.types";

const { Schema, model } = mongoose;

export const CARE_ALERT_TYPES = [
  "abnormal_vitals",
  "missed_visit",
  "missed_medication",
  "overdue_note",
  "new_incident",
  "licence_expiring",
] as const;

export type CareAlertType = (typeof CARE_ALERT_TYPES)[number];

export interface ICareAlert {
  _id: mongoose.Types.ObjectId;
  type: CareAlertType;
  severity: "high" | "medium" | "low";
  title: string;
  message: string;
  patient?: mongoose.Types.ObjectId | null;
  staff?: mongoose.Types.ObjectId | null;
  // One alert per underlying event, however often the checks run.
  dedupeKey: string;
  status: "active" | "acknowledged";
  acknowledgedBy: IActor | null;
  acknowledgedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const careAlertSchema = new Schema<ICareAlert>(
  {
    type: { type: String, enum: CARE_ALERT_TYPES, required: true },
    severity: { type: String, enum: ["high", "medium", "low"], required: true },
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    patient: { type: Schema.Types.ObjectId, ref: "Patient", default: null },
    staff: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
    dedupeKey: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ["active", "acknowledged"],
      default: "active",
    },
    acknowledgedBy: { type: actorSchema, default: null },
    acknowledgedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: "care_alerts" }
);

careAlertSchema.index({ status: 1, createdAt: -1 });

export default model<ICareAlert>("CareAlert", careAlertSchema);
