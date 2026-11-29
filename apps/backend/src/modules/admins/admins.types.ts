import mongoose from "mongoose";

export type ObjectId = mongoose.Types.ObjectId;

export type AdminStatus = "active" | "inactive" | "deleted";

export enum AdminRole {
  INVENTORY_MANAGER = "INVENTORY_MANAGER",
  INVENTORY_EDITOR = "INVENTORY_EDITOR",
  CARE_ADMIN = "CARE_ADMIN",
  CLINICAL_MANAGER = "CLINICAL_MANAGER",
  NURSE = "NURSE",
  CAREGIVER = "CAREGIVER",
}

export const CARE_ROLES = [
  AdminRole.CARE_ADMIN,
  AdminRole.CLINICAL_MANAGER,
  AdminRole.NURSE,
  AdminRole.CAREGIVER,
];

export type StaffAvailability = "available" | "unavailable" | "on_leave";

export interface IStaffProfile {
  address?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  licenceNumber?: string;
  licenceExpiry?: Date | null;
  availability: StaffAvailability;
  availabilityNote?: string;
  leaveUntil?: Date | null;
}

export interface IAdmin {
  _id: ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  isSuperAdmin: boolean;
  roles: AdminRole[];
  status: AdminStatus;
  phone?: string;
  twoStepLogin?: boolean;
  staff?: IStaffProfile;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IAdminLogin {
  email: string;
  password: string;
}
