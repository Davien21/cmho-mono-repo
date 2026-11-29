import mongoose from "mongoose";
import { actorSchema } from "../patients/patients.model";
import { IActor } from "../patients/patients.types";

const { Schema, model } = mongoose;

export interface IMedication {
  _id: mongoose.Types.ObjectId;
  patient: mongoose.Types.ObjectId;
  name: string;
  dose: string;
  route: string;
  // Wall-clock times in the agency's timezone, "HH:mm".
  times: string[];
  startDate: Date;
  endDate?: Date | null;
  instructions?: string;
  prescribedBy?: string;
  status: "active" | "stopped";
  stoppedAt?: Date | null;
  stopReason?: string;
  // Why it was prescribed despite a recorded allergy, when that applies.
  allergyOverrideReason?: string;
  createdBy: IActor;
  createdAt: Date;
  updatedAt: Date;
}

const medicationSchema = new Schema<IMedication>(
  {
    patient: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    name: { type: String, required: true, trim: true },
    dose: { type: String, required: true, trim: true },
    route: { type: String, required: true, trim: true },
    times: { type: [String], required: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, default: null },
    instructions: { type: String, trim: true },
    prescribedBy: { type: String, trim: true },
    status: { type: String, enum: ["active", "stopped"], default: "active" },
    stoppedAt: { type: Date, default: null },
    stopReason: { type: String, trim: true },
    allergyOverrideReason: { type: String, trim: true },
    createdBy: { type: actorSchema, required: true },
  },
  { timestamps: true, collection: "medications" }
);

medicationSchema.index({ patient: 1, status: 1 });

export interface IMedicationDose {
  _id: mongoose.Types.ObjectId;
  medication: mongoose.Types.ObjectId;
  patient: mongoose.Types.ObjectId;
  scheduledFor: Date;
  status: "given" | "missed" | "refused";
  note?: string;
  recordedBy: IActor & { role: string };
  createdAt: Date;
  updatedAt: Date;
}

const medicationDoseSchema = new Schema<IMedicationDose>(
  {
    medication: {
      type: Schema.Types.ObjectId,
      ref: "Medication",
      required: true,
    },
    patient: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    scheduledFor: { type: Date, required: true },
    status: {
      type: String,
      enum: ["given", "missed", "refused"],
      required: true,
    },
    note: { type: String, trim: true },
    recordedBy: {
      type: new Schema(
        {
          id: { type: Schema.Types.ObjectId, required: true },
          name: { type: String, required: true },
          role: { type: String, required: true },
        },
        { _id: false }
      ),
      required: true,
    },
  },
  { timestamps: true, collection: "medication_doses" }
);

medicationDoseSchema.index({ medication: 1, scheduledFor: 1 }, { unique: true });
medicationDoseSchema.index({ patient: 1, scheduledFor: 1 });

export const MedicationDose = model<IMedicationDose>(
  "MedicationDose",
  medicationDoseSchema
);

export default model<IMedication>("Medication", medicationSchema);
