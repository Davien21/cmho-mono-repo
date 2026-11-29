import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { yupResolver } from "@hookform/resolvers/yup";
import * as yup from "yup";
import { toast } from "sonner";

import { Input } from "@/components/ui/input";
import { FormDialog } from "@/components/care/FormDialog";
import { SelectField, TagInput, TextareaField } from "@/components/care/fields";
import {
  useRegisterPatientMutation,
  useUpdatePatientMutation,
} from "@/store/care-slice";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { ageOf, toDayString } from "@/lib/care";
import { IPatient } from "@/types/care";

interface FormValues {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  age: string;
  gender: "female" | "male" | "other";
  address: string;
  phone: string;
  emergencyName: string;
  emergencyRelationship: string;
  emergencyPhone: string;
  reasonForCare: string;
  hospital: string;
  dischargeDate: string;
  diagnosis: string;
  dischargeNotes: string;
  allergies: string[];
  conditions: string[];
  healthNotes: string;
}

const phone = yup
  .string()
  .trim()
  .min(7, "Enter a full phone number")
  .required("Phone number is required");

const schema = yup.object({
  firstName: yup.string().trim().required("First name is required"),
  lastName: yup.string().trim().required("Last name is required"),
  dateOfBirth: yup.string().default(""),
  age: yup
    .string()
    .default("")
    .test("age-or-dob", "Enter a date of birth or an age", function (value) {
      return !!value || !!this.parent.dateOfBirth;
    })
    .test("age-range", "Enter an age between 0 and 120", (value) => {
      if (!value) return true;
      const age = Number(value);
      return Number.isInteger(age) && age >= 0 && age <= 120;
    }),
  gender: yup
    .mixed<FormValues["gender"]>()
    .oneOf(["female", "male", "other"], "Choose a gender")
    .required("Choose a gender"),
  address: yup.string().trim().required("Address is required"),
  phone,
  emergencyName: yup.string().trim().required("Name is required"),
  emergencyRelationship: yup.string().trim().required("Relationship is required"),
  emergencyPhone: phone,
  reasonForCare: yup.string().trim().required("Reason for care is required"),
  hospital: yup.string().default(""),
  dischargeDate: yup.string().default(""),
  diagnosis: yup.string().default(""),
  dischargeNotes: yup.string().default(""),
  allergies: yup.array().of(yup.string().required()).default([]),
  conditions: yup.array().of(yup.string().required()).default([]),
  healthNotes: yup.string().default(""),
});

const valuesFrom = (patient?: IPatient): FormValues => ({
  firstName: patient?.firstName ?? "",
  lastName: patient?.lastName ?? "",
  dateOfBirth:
    patient && !patient.dobEstimated ? patient.dateOfBirth.slice(0, 10) : "",
  age: patient?.dobEstimated ? String(ageOf(patient.dateOfBirth)) : "",
  gender: patient?.gender ?? ("" as FormValues["gender"]),
  address: patient?.address ?? "",
  phone: patient?.phone ?? "",
  emergencyName: patient?.emergencyContact.name ?? "",
  emergencyRelationship: patient?.emergencyContact.relationship ?? "",
  emergencyPhone: patient?.emergencyContact.phone ?? "",
  reasonForCare: patient?.reasonForCare ?? "",
  hospital: patient?.hospitalDischarge?.hospital ?? "",
  dischargeDate: patient?.hospitalDischarge?.dischargeDate?.slice(0, 10) ?? "",
  diagnosis: patient?.hospitalDischarge?.diagnosis ?? "",
  dischargeNotes: patient?.hospitalDischarge?.notes ?? "",
  allergies: patient?.allergies ?? [],
  conditions: patient?.conditions ?? [],
  healthNotes: patient?.healthNotes ?? "",
});

interface PatientFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Pass a patient to edit their details; leave out to register a new one.
  patient?: IPatient;
  onSaved?: (patient: IPatient) => void;
}

export function PatientFormDialog({
  open,
  onOpenChange,
  patient,
  onSaved,
}: PatientFormDialogProps) {
  const [registerPatient, { isLoading: isRegistering }] =
    useRegisterPatientMutation();
  const [updatePatient, { isLoading: isUpdating }] = useUpdatePatientMutation();

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: yupResolver(schema),
    defaultValues: valuesFrom(patient),
  });

  useEffect(() => {
    if (open) reset(valuesFrom(patient));
  }, [open, patient, reset]);

  const save = async (values: FormValues) => {
    const body = {
      firstName: values.firstName,
      lastName: values.lastName,
      ...(values.dateOfBirth
        ? { dateOfBirth: values.dateOfBirth }
        : { age: Number(values.age) }),
      gender: values.gender,
      address: values.address,
      phone: values.phone,
      emergencyContact: {
        name: values.emergencyName,
        relationship: values.emergencyRelationship,
        phone: values.emergencyPhone,
      },
      reasonForCare: values.reasonForCare,
      hospitalDischarge: {
        hospital: values.hospital,
        dischargeDate: values.dischargeDate || null,
        diagnosis: values.diagnosis,
        notes: values.dischargeNotes,
      },
      allergies: values.allergies,
      conditions: values.conditions,
      healthNotes: values.healthNotes,
    };

    try {
      const response = patient
        ? await updatePatient({ id: patient._id, ...body }).unwrap()
        : await registerPatient(body).unwrap();

      toast.success(patient ? "Patient details updated" : "Patient registered");
      onOpenChange(false);
      onSaved?.(response.data);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not save the patient");
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={patient ? "Edit patient details" : "Register a patient"}
      size="lg"
      submitLabel={patient ? "Save changes" : "Register patient"}
      isLoading={isRegistering || isUpdating}
      onSubmit={handleSubmit(save)}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="First name"
          {...register("firstName")}
          formError={errors.firstName?.message}
        />
        <Input
          label="Last name"
          {...register("lastName")}
          formError={errors.lastName?.message}
        />
        <Input
          type="date"
          label="Date of birth"
          max={toDayString()}
          {...register("dateOfBirth")}
        />
        <Input
          type="number"
          label="Or age, if the date is not known"
          {...register("age")}
          disabled={!!watch("dateOfBirth")}
          formError={errors.age?.message}
        />
        <SelectField
          label="Gender"
          value={watch("gender")}
          onChange={(value) => setValue("gender", value, { shouldValidate: true })}
          options={[
            { value: "female", label: "Female" },
            { value: "male", label: "Male" },
            { value: "other", label: "Other" },
          ]}
          error={errors.gender?.message}
        />
        <Input
          label="Phone number"
          type="tel"
          {...register("phone")}
          formError={errors.phone?.message}
        />
        <div className="sm:col-span-2">
          <Input
            label="Home address"
            {...register("address")}
            formError={errors.address?.message}
          />
        </div>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-gray-900">
          Emergency contact
        </legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <Input
            label="Name"
            {...register("emergencyName")}
            formError={errors.emergencyName?.message}
          />
          <Input
            label="Relationship"
            placeholder="For example: daughter"
            {...register("emergencyRelationship")}
            formError={errors.emergencyRelationship?.message}
          />
          <Input
            label="Phone number"
            type="tel"
            {...register("emergencyPhone")}
            formError={errors.emergencyPhone?.message}
          />
        </div>
      </fieldset>

      <TextareaField
        label="Reason for care"
        {...register("reasonForCare")}
        error={errors.reasonForCare?.message}
      />

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-gray-900">
          Health information
        </legend>
        <TagInput
          label="Allergies"
          tone="danger"
          placeholder="For example: penicillin"
          values={watch("allergies")}
          onChange={(values) => setValue("allergies", values)}
        />
        <TagInput
          label="Health conditions"
          placeholder="For example: hypertension"
          values={watch("conditions")}
          onChange={(values) => setValue("conditions", values)}
        />
        <TextareaField
          label="Other key health information"
          rows={2}
          {...register("healthNotes")}
        />
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-gray-900">
          Hospital discharge (optional)
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Hospital" {...register("hospital")} />
          <Input
            type="date"
            label="Date discharged"
            max={toDayString()}
            {...register("dischargeDate")}
          />
          <div className="sm:col-span-2">
            <Input label="Diagnosis" {...register("diagnosis")} />
          </div>
        </div>
        <TextareaField
          label="Discharge instructions"
          rows={2}
          {...register("dischargeNotes")}
        />
      </fieldset>
    </FormDialog>
  );
}
