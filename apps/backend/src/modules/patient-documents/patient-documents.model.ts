import mongoose from "mongoose";
import { actorSchema } from "../patients/patients.model";
import { IActor } from "../patients/patients.types";

const { Schema, model } = mongoose;

export const DOCUMENT_CATEGORIES = [
  "discharge_summary",
  "lab_result",
  "wound_photo",
  "consent_form",
  "other",
] as const;

export interface IPatientDocument {
  _id: mongoose.Types.ObjectId;
  patient: mongoose.Types.ObjectId;
  category: (typeof DOCUMENT_CATEGORIES)[number];
  title: string;
  note?: string;
  fileId: mongoose.Types.ObjectId;
  filename: string;
  mimeType: string;
  size: number;
  uploadedBy: IActor;
  createdAt: Date;
  updatedAt: Date;
}

const patientDocumentSchema = new Schema<IPatientDocument>(
  {
    patient: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    category: { type: String, enum: DOCUMENT_CATEGORIES, required: true },
    title: { type: String, required: true, trim: true },
    note: { type: String, trim: true },
    fileId: { type: Schema.Types.ObjectId, required: true },
    filename: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    uploadedBy: { type: actorSchema, required: true },
  },
  { timestamps: true, collection: "patient_documents" }
);

patientDocumentSchema.index({ patient: 1, createdAt: -1 });

export interface IConsent {
  _id: mongoose.Types.ObjectId;
  patient: mongoose.Types.ObjectId;
  title: string;
  method: "electronic" | "paper";
  statement?: string;
  signerName: string;
  signerRelationship: string;
  signature?: string;
  document?: mongoose.Types.ObjectId | null;
  signedAt: Date;
  recordedBy: IActor;
  createdAt: Date;
  updatedAt: Date;
}

const consentSchema = new Schema<IConsent>(
  {
    patient: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    title: { type: String, required: true, trim: true },
    method: { type: String, enum: ["electronic", "paper"], required: true },
    statement: { type: String, trim: true },
    signerName: { type: String, required: true, trim: true },
    signerRelationship: { type: String, required: true, trim: true },
    signature: { type: String },
    document: {
      type: Schema.Types.ObjectId,
      ref: "PatientDocument",
      default: null,
    },
    signedAt: { type: Date, required: true },
    recordedBy: { type: actorSchema, required: true },
  },
  { timestamps: true, collection: "patient_consents" }
);

consentSchema.index({ patient: 1, signedAt: -1 });

export const Consent = model<IConsent>("Consent", consentSchema);

export default model<IPatientDocument>("PatientDocument", patientDocumentSchema);
