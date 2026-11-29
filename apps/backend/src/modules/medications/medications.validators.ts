import * as yup from "yup";

const time = yup
  .string()
  .matches(/^([01]\d|2[0-3]):[0-5]\d$/, "Times must look like 08:00");

export const addMedicationSchema = yup.object({
  name: yup.string().trim().required().label("Medication name"),
  dose: yup.string().trim().required().label("Dose"),
  route: yup.string().trim().required().label("Route"),
  times: yup
    .array()
    .of(time.required())
    .min(1, "Add at least one time")
    .required()
    .label("Times"),
  startDate: yup
    .string()
    .matches(/^\d{4}-\d{2}-\d{2}$/, "Invalid start date")
    .required()
    .label("Start date"),
  endDate: yup
    .string()
    .matches(/^\d{4}-\d{2}-\d{2}$/, "Invalid end date")
    .nullable(),
  instructions: yup.string().trim(),
  prescribedBy: yup.string().trim(),
  allergyOverrideReason: yup.string().trim(),
});

export const stopMedicationSchema = yup.object({
  reason: yup.string().trim().required().label("Reason"),
});

export const recordDoseSchema = yup.object({
  scheduledFor: yup.date().required().label("Dose time"),
  status: yup
    .string()
    .oneOf(["given", "missed", "refused"])
    .required()
    .label("Status"),
  note: yup.string().trim(),
});
