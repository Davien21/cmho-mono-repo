import mongoose from "mongoose";
import { IPatient } from "./patients.types";

const { Schema, model } = mongoose;

export const actorSchema = new Schema(
  {
    id: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const patientSchema = new Schema<IPatient>(
  {
    patientNumber: { type: String, required: true, unique: true },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    dateOfBirth: { type: Date, required: true },
    dobEstimated: { type: Boolean, default: false },
    gender: { type: String, enum: ["female", "male", "other"], required: true },
    address: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    emergencyContact: {
      name: { type: String, required: true, trim: true },
      relationship: { type: String, required: true, trim: true },
      phone: { type: String, required: true, trim: true },
    },
    reasonForCare: { type: String, required: true, trim: true },
    hospitalDischarge: {
      hospital: { type: String, trim: true },
      dischargeDate: { type: Date, default: null },
      diagnosis: { type: String, trim: true },
      notes: { type: String, trim: true },
    },
    allergies: { type: [String], default: [] },
    conditions: { type: [String], default: [] },
    healthNotes: { type: String, trim: true },
    status: {
      type: String,
      enum: ["active", "discharged"],
      default: "active",
    },
    admittedAt: { type: Date, default: Date.now },
    discharge: {
      type: new Schema(
        {
          at: { type: Date, required: true },
          by: { type: actorSchema, required: true },
          reason: { type: String, required: true, trim: true },
          summary: { type: String, trim: true },
        },
        { _id: false }
      ),
      default: null,
    },
    assignedStaff: [
      new Schema(
        {
          staff: { type: Schema.Types.ObjectId, ref: "Admin", required: true },
          assignedAt: { type: Date, default: Date.now },
          assignedBy: { type: actorSchema, required: true },
        },
        { _id: false }
      ),
    ],
    createdBy: { type: actorSchema, required: true },
  },
  { timestamps: true, collection: "patients" }
);

patientSchema.index({ status: 1, lastName: 1 });
patientSchema.index({ "assignedStaff.staff": 1, status: 1 });

const counterSchema = new Schema(
  { _id: String, value: { type: Number, default: 0 } },
  { collection: "counters" }
);

const Counter = model("Counter", counterSchema);

export async function nextPatientNumber() {
  const counter = await Counter.findOneAndUpdate(
    { _id: "patient" },
    { $inc: { value: 1 } },
    { new: true, upsert: true }
  );

  return `P-${String(counter.value).padStart(4, "0")}`;
}

export default model<IPatient>("Patient", patientSchema);
