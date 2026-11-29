import mongoose from "mongoose";
import { actorSchema } from "../patients/patients.model";
import { IActor } from "../patients/patients.types";

const { Schema, model } = mongoose;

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
  _id: mongoose.Types.ObjectId;
  patient: mongoose.Types.ObjectId;
  staff: mongoose.Types.ObjectId;
  scheduledStart: Date;
  scheduledEnd: Date;
  purpose?: string;
  status: VisitStatus;
  cancelReason?: string;
  // Set when a manager closes a visit that was recorded on paper.
  manualNote?: string;
  checkIn?: {
    at: Date;
    method: "code" | "gps";
    location?: ILocation | null;
    codeFailureReason?: string;
  } | null;
  checkOut?: {
    at: Date;
    location?: ILocation | null;
    locationError?: string;
    signature: string;
    signerName: string;
    signerRelationship: string;
  } | null;
  checkInCode?: {
    hash: string;
    expiresAt: Date;
    attempts: number;
    sentTo: string;
  } | null;
  createdBy: IActor;
  createdAt: Date;
  updatedAt: Date;
}

const locationSchema = new Schema(
  {
    latitude: { type: Number, required: true },
    longitude: { type: Number, required: true },
    accuracy: Number,
  },
  { _id: false }
);

const visitSchema = new Schema<IVisit>(
  {
    patient: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    staff: { type: Schema.Types.ObjectId, ref: "Admin", required: true },
    scheduledStart: { type: Date, required: true },
    scheduledEnd: { type: Date, required: true },
    purpose: { type: String, trim: true },
    status: {
      type: String,
      enum: ["scheduled", "in_progress", "completed", "missed", "cancelled"],
      default: "scheduled",
    },
    cancelReason: { type: String, trim: true },
    manualNote: { type: String, trim: true },
    checkIn: {
      type: new Schema(
        {
          at: { type: Date, required: true },
          method: { type: String, enum: ["code", "gps"], required: true },
          location: { type: locationSchema, default: null },
          codeFailureReason: { type: String, trim: true },
        },
        { _id: false }
      ),
      default: null,
    },
    checkOut: {
      type: new Schema(
        {
          at: { type: Date, required: true },
          location: { type: locationSchema, default: null },
          locationError: { type: String, trim: true },
          signature: { type: String, required: true },
          signerName: { type: String, required: true, trim: true },
          signerRelationship: { type: String, required: true, trim: true },
        },
        { _id: false }
      ),
      default: null,
    },
    checkInCode: {
      type: new Schema(
        {
          hash: { type: String, required: true },
          expiresAt: { type: Date, required: true },
          attempts: { type: Number, default: 0 },
          sentTo: { type: String, required: true },
        },
        { _id: false }
      ),
      default: null,
      select: false,
    },
    createdBy: { type: actorSchema, required: true },
  },
  { timestamps: true, collection: "visits" }
);

visitSchema.index({ scheduledStart: 1 });
visitSchema.index({ staff: 1, scheduledStart: 1 });
visitSchema.index({ patient: 1, scheduledStart: -1 });
visitSchema.index({ status: 1, scheduledStart: 1 });

export default model<IVisit>("Visit", visitSchema);
