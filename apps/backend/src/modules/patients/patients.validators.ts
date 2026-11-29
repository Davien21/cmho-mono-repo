import * as yup from "yup";
import { paginationQuerySchema } from "../../validators/general.validator";

export const objectId = yup
  .string()
  .matches(/^[0-9a-fA-F]{24}$/, "Invalid id");

const phone = yup.string().trim().min(7).max(20);
const stringList = yup.array().of(yup.string().trim().required());

const patientFields = {
  firstName: yup.string().trim().label("First name"),
  lastName: yup.string().trim().label("Last name"),
  dateOfBirth: yup.date().max(new Date(), "Date of birth cannot be in the future"),
  age: yup.number().integer().min(0).max(120).label("Age"),
  gender: yup.string().oneOf(["female", "male", "other"]).label("Gender"),
  address: yup.string().trim().label("Address"),
  phone: phone.label("Phone number"),
  emergencyContact: yup.object({
    name: yup.string().trim().required().label("Emergency contact name"),
    relationship: yup.string().trim().required().label("Relationship"),
    phone: phone.required().label("Emergency contact phone"),
  }),
  reasonForCare: yup.string().trim().label("Reason for care"),
  hospitalDischarge: yup
    .object({
      hospital: yup.string().trim(),
      dischargeDate: yup.date().nullable(),
      diagnosis: yup.string().trim(),
      notes: yup.string().trim(),
    })
    .default(undefined),
  allergies: stringList,
  conditions: stringList,
  healthNotes: yup.string().trim(),
};

export const registerPatientSchema = yup
  .object({
    ...patientFields,
    firstName: patientFields.firstName.required(),
    lastName: patientFields.lastName.required(),
    gender: patientFields.gender.required(),
    address: patientFields.address.required(),
    phone: patientFields.phone.required(),
    emergencyContact: patientFields.emergencyContact.required(),
    reasonForCare: patientFields.reasonForCare.required(),
  })
  .test(
    "age-or-dob",
    "Enter a date of birth or an age",
    (value) => !!value.dateOfBirth || value.age !== undefined
  );

export const updatePatientSchema = yup.object(patientFields);

export const dischargePatientSchema = yup.object({
  reason: yup.string().trim().required().label("Reason for discharge"),
  summary: yup.string().trim(),
});

export const assignmentsSchema = yup.object({
  staffIds: yup.array().of(objectId.required()).required().label("Staff"),
});

export const listPatientsSchema = paginationQuerySchema.shape({
  status: yup.string().oneOf(["active", "discharged"]),
  search: yup.string().trim(),
});
