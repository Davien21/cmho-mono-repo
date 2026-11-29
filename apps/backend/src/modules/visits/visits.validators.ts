import * as yup from "yup";
import { objectId } from "../patients/patients.validators";

const location = yup
  .object({
    latitude: yup.number().min(-90).max(90).required(),
    longitude: yup.number().min(-180).max(180).required(),
    accuracy: yup.number().min(0),
  })
  .default(undefined);

export const scheduleVisitSchema = yup.object({
  patient: objectId.required().label("Patient"),
  staff: objectId.required().label("Staff member"),
  scheduledStart: yup.date().required().label("Start time"),
  scheduledEnd: yup
    .date()
    .required()
    .min(yup.ref("scheduledStart"), "The visit must end after it starts")
    .label("End time"),
  purpose: yup.string().trim(),
});

export const updateVisitSchema = yup.object({
  staff: objectId.label("Staff member"),
  scheduledStart: yup.date().label("Start time"),
  scheduledEnd: yup.date().label("End time"),
  purpose: yup.string().trim(),
  status: yup.string().oneOf(["cancelled", "completed"]),
  cancelReason: yup.string().trim(),
  manualNote: yup.string().trim(),
});

export const sendCheckInCodeSchema = yup.object({
  recipient: yup.string().oneOf(["patient", "emergency_contact"]).required(),
});

export const checkInSchema = yup.object({
  code: yup.string().trim(),
  location,
  codeFailureReason: yup.string().trim(),
});

export const checkOutSchema = yup.object({
  location,
  locationError: yup.string().trim(),
  signature: yup
    .string()
    .matches(/^data:image\/png;base64,/, "A signature is required")
    .max(400_000, "The signature image is too large")
    .required()
    .label("Signature"),
  signerName: yup.string().trim().required().label("Name of the person signing"),
  signerRelationship: yup.string().trim().required().label("Relationship"),
});
