import mongoose from "mongoose";
import { AdminRole, IAdmin } from "./admins.types";

const { Schema, model } = mongoose;

const staffProfileSchema = new Schema(
  {
    address: { type: String, trim: true },
    emergencyContactName: { type: String, trim: true },
    emergencyContactPhone: { type: String, trim: true },
    licenceNumber: { type: String, trim: true },
    licenceExpiry: { type: Date, default: null },
    availability: {
      type: String,
      enum: ["available", "unavailable", "on_leave"],
      default: "available",
    },
    availabilityNote: { type: String, trim: true },
    leaveUntil: { type: Date, default: null },
  },
  { _id: false }
);

const adminSchema = new Schema<IAdmin>(
  {
    name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    passwordHash: { type: String, required: true },
    isSuperAdmin: { type: Boolean, required: true, default: false },
    roles: {
      type: [String],
      enum: Object.values(AdminRole),
      required: true,
      default: [],
    },
    status: {
      type: String,
      enum: ["active", "inactive", "deleted"],
      required: true,
      default: "active",
    },
    phone: { type: String, trim: true },
    twoStepLogin: { type: Boolean, default: false },
    staff: { type: staffProfileSchema, default: undefined },
  },
  {
    timestamps: true,
    collection: "admins",
  }
);

export default model<IAdmin>("Admin", adminSchema);
