import * as yup from "yup";
import { AdminRole, CARE_ROLES } from "../admins/admins.types";

const profile = {
  name: yup.string().trim().label("Name"),
  email: yup.string().trim().email().label("Email"),
  phone: yup.string().trim().min(7).max(20).label("Phone number"),
  password: yup.string().min(8).label("Password"),
  role: yup
    .mixed<AdminRole>()
    .oneOf(CARE_ROLES)
    .label("Role"),
  address: yup.string().trim(),
  emergencyContactName: yup.string().trim(),
  emergencyContactPhone: yup.string().trim(),
  licenceNumber: yup.string().trim(),
  licenceExpiry: yup.date().nullable(),
};

export const addStaffSchema = yup.object({
  ...profile,
  name: profile.name.required(),
  email: profile.email.required(),
  phone: profile.phone.required(),
  password: profile.password.required(),
  role: profile.role.required(),
});

export const updateStaffSchema = yup.object({
  ...profile,
  status: yup.string().oneOf(["active", "inactive"]),
});

export const availabilitySchema = yup.object({
  availability: yup
    .string()
    .oneOf(["available", "unavailable", "on_leave"])
    .required()
    .label("Availability"),
  note: yup.string().trim(),
  leaveUntil: yup.date().nullable(),
});
