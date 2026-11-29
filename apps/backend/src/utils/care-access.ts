import { AdminRole, CARE_ROLES, IAdmin } from "../modules/admins/admins.types";

export type CareUser = Pick<IAdmin, "_id" | "name" | "isSuperAdmin" | "roles">;

const hasAny = (user: CareUser, roles: AdminRole[]) =>
  (user.roles || []).some((role) => roles.includes(role));

export const isCareAdmin = (user: CareUser) =>
  user.isSuperAdmin || hasAny(user, [AdminRole.CARE_ADMIN]);

export const isCareManager = (user: CareUser) =>
  isCareAdmin(user) || hasAny(user, [AdminRole.CLINICAL_MANAGER]);

export const isNurse = (user: CareUser) => hasAny(user, [AdminRole.NURSE]);

export const isCaregiver = (user: CareUser) =>
  hasAny(user, [AdminRole.CAREGIVER]);

export const hasCareAccess = (user: CareUser) =>
  user.isSuperAdmin || hasAny(user, CARE_ROLES);

// Care staff must not reach payroll or inventory data through the shared login.
export const isCareOnlyAccount = (user: CareUser) =>
  !user.isSuperAdmin &&
  hasAny(user, CARE_ROLES) &&
  !hasAny(user, [AdminRole.INVENTORY_MANAGER, AdminRole.INVENTORY_EDITOR]);

export const requiresTwoStepLogin = (
  user: Pick<IAdmin, "roles" | "twoStepLogin">
) => !!user.twoStepLogin || (user.roles || []).some((r) => CARE_ROLES.includes(r));

export type CareRoleLabel =
  | "Admin"
  | "Clinical Manager"
  | "Nurse"
  | "Caregiver";

export const careRoleLabel = (user: CareUser): CareRoleLabel => {
  if (isCareAdmin(user)) return "Admin";
  if (hasAny(user, [AdminRole.CLINICAL_MANAGER])) return "Clinical Manager";
  if (isNurse(user)) return "Nurse";
  return "Caregiver";
};

export const authorOf = (user: CareUser) => ({
  id: user._id,
  name: user.name,
  role: careRoleLabel(user),
});

// Assessments, nursing notes, medications and documents are for nurses and managers.
export const isClinician = (user: CareUser) => isCareManager(user) || isNurse(user);
