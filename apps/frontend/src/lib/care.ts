import { env } from "@/env";
import { IAdmin } from "@/types";
import { CareRole, ILocation, IVitals } from "@/types/care";
import { useGetCurrentUserQuery } from "@/store/auth-slice";

type RoleHolder = Pick<IAdmin, "roles" | "isSuperAdmin">;

const has = (user: RoleHolder | undefined, ...roles: string[]) =>
  !!user && user.roles.some((role) => roles.includes(role));

export const isCareAdmin = (user?: RoleHolder) =>
  !!user && (user.isSuperAdmin || has(user, CareRole.CARE_ADMIN));

export const isCareManager = (user?: RoleHolder) =>
  isCareAdmin(user) || has(user, CareRole.CLINICAL_MANAGER);

export const isNurse = (user?: RoleHolder) => has(user, CareRole.NURSE);

export const isCaregiver = (user?: RoleHolder) => has(user, CareRole.CAREGIVER);

// Assessments, nursing notes, medications and documents are for nurses and managers.
export const isClinician = (user?: RoleHolder) => isCareManager(user) || isNurse(user);

export const hasCareAccess = (user?: RoleHolder) =>
  !!user && (user.isSuperAdmin || has(user, ...Object.values(CareRole)));

// Care staff only get the Home Care app; payroll and inventory stay closed to them.
export const isCareOnly = (user?: RoleHolder) =>
  !!user &&
  !user.isSuperAdmin &&
  has(user, ...Object.values(CareRole)) &&
  !has(user, "INVENTORY_MANAGER", "INVENTORY_EDITOR");

export const CARE_ROLE_LABELS: Record<CareRole, string> = {
  [CareRole.CARE_ADMIN]: "Admin",
  [CareRole.CLINICAL_MANAGER]: "Clinical Manager",
  [CareRole.NURSE]: "Nurse",
  [CareRole.CAREGIVER]: "Caregiver (PSW)",
};

export const careRoleOf = (user?: RoleHolder) =>
  Object.values(CareRole).find((role) => user?.roles.includes(role));

export const careRoleLabel = (user?: RoleHolder) => {
  const role = careRoleOf(user);
  if (role) return CARE_ROLE_LABELS[role];
  return user?.isSuperAdmin ? "Admin" : "";
};

export function useCareUser() {
  const { data, isLoading } = useGetCurrentUserQuery();
  const user = data?.data;

  return {
    user,
    isLoading,
    isAdmin: isCareAdmin(user),
    isManager: isCareManager(user),
    isNurse: isNurse(user),
    isCaregiver: isCaregiver(user),
    isClinician: isClinician(user),
    roleLabel: careRoleLabel(user),
  };
}

export const fullName = (person?: { firstName: string; lastName: string } | null) =>
  person ? `${person.firstName} ${person.lastName}` : "";

export const humanize = (value?: string | null) => {
  if (!value) return "";
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export function ageOf(dateOfBirth: string) {
  const born = new Date(dateOfBirth);
  const today = new Date();
  const hadBirthday =
    today.getMonth() > born.getMonth() ||
    (today.getMonth() === born.getMonth() && today.getDate() >= born.getDate());

  return today.getFullYear() - born.getFullYear() - (hadBirthday ? 0 : 1);
}

type DateInput = string | Date | null | undefined;

const format = (value: DateInput, options: Intl.DateTimeFormatOptions) =>
  value ? new Intl.DateTimeFormat("en-GB", options).format(new Date(value)) : "";

export const formatDay = (value: DateInput) =>
  format(value, { day: "numeric", month: "short", year: "numeric" });

export const formatTime = (value: DateInput) =>
  format(value, { hour: "numeric", minute: "2-digit", hour12: true });

export const formatDateTime = (value: DateInput) =>
  value ? `${formatDay(value)}, ${formatTime(value)}` : "";

export const formatWeekday = (value: DateInput) =>
  format(value, { weekday: "long", day: "numeric", month: "long" });

const pad = (value: number) => String(value).padStart(2, "0");

// "YYYY-MM-DD" in the viewer's own timezone, for date inputs and API day filters.
export const toDayString = (date: Date = new Date()) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

// The value a <input type="datetime-local"> expects.
export const toDateTimeInput = (date: Date = new Date()) =>
  `${toDayString(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

export const addDays = (date: Date, days: number) => {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
};

export const startOfDay = (date: Date = new Date()) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

export const VITAL_FIELDS: Array<{
  key: keyof IVitals;
  label: string;
  unit: string;
  low?: number;
  high?: number;
  step?: number;
}> = [
  { key: "temperature", label: "Temperature", unit: "°C", low: 35, high: 38, step: 0.1 },
  { key: "pulse", label: "Pulse", unit: "bpm", low: 50, high: 110 },
  { key: "respiratoryRate", label: "Breathing rate", unit: "/min", low: 10, high: 24 },
  { key: "systolic", label: "Systolic BP", unit: "mmHg", low: 90, high: 160 },
  { key: "diastolic", label: "Diastolic BP", unit: "mmHg", low: 50, high: 100 },
  { key: "oxygenSaturation", label: "Oxygen saturation", unit: "%", low: 92 },
  { key: "bloodGlucose", label: "Blood glucose", unit: "mmol/L", low: 3.9, high: 13.9, step: 0.1 },
];

export const isVitalAbnormal = (key: keyof IVitals, value?: number | null) => {
  if (value === undefined || value === null) return false;
  const field = VITAL_FIELDS.find((item) => item.key === key);
  if (!field) return false;

  return (
    (field.low !== undefined && value < field.low) ||
    (field.high !== undefined && value > field.high)
  );
};

export const hasVitals = (vitals?: IVitals | null) =>
  !!vitals && Object.values(vitals).some((value) => value !== undefined && value !== null);

// Resolves with the device's position, or a plain reason it could not be read.
export function getCurrentLocation(): Promise<
  { location: ILocation; error?: undefined } | { location?: undefined; error: string }
> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve({ error: "This device cannot share its location" });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({
          location: {
            latitude: coords.latitude,
            longitude: coords.longitude,
            accuracy: Math.round(coords.accuracy),
          },
        }),
      (error) =>
        resolve({
          error:
            error.code === error.PERMISSION_DENIED
              ? "Location access was not allowed"
              : "The location could not be found",
        }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  });
}

export const mapsLink = (location: ILocation) =>
  `https://www.google.com/maps?q=${location.latitude},${location.longitude}`;

// Patient files are only served to a signed-in member of staff, so they are
// fetched with the session and shown from memory instead of linked directly.
export async function fetchPatientFile(documentId: string) {
  const response = await fetch(
    `${env.API_BASE_URL}/care/documents/${documentId}/file`,
    { credentials: "include" }
  );
  if (!response.ok) throw new Error("The file could not be opened");

  return URL.createObjectURL(await response.blob());
}

export function downloadCsv(filename: string, rows: Array<Array<string | number>>) {
  const escape = (cell: string | number) => `"${String(cell).replace(/"/g, '""')}"`;
  const csv = rows.map((row) => row.map(escape).join(",")).join("\n");

  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}
