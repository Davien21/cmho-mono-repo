import * as yup from "yup";
import { CareRecordKind } from "./care-records.model";
import { objectId } from "../patients/patients.validators";

const text = yup.string().trim();
const risk = yup.string().oneOf(["low", "medium", "high"]);

const vitals = yup
  .object({
    temperature: yup.number().min(25).max(45).label("Temperature"),
    pulse: yup.number().min(20).max(250).label("Pulse"),
    respiratoryRate: yup.number().min(4).max(80).label("Breathing rate"),
    systolic: yup.number().min(40).max(300).label("Systolic BP"),
    diastolic: yup.number().min(20).max(200).label("Diastolic BP"),
    oxygenSaturation: yup.number().min(40).max(100).label("Oxygen saturation"),
    bloodGlucose: yup.number().min(0.5).max(60).label("Blood glucose"),
  })
  .default(undefined);

const common = {
  occurredAt: yup.date().label("Visit time"),
  isLateEntry: yup.boolean(),
  lateReason: text,
  visit: objectId.nullable(),
};

export const careRecordSchemas: Record<CareRecordKind, yup.AnyObjectSchema> = {
  assessment: yup.object({
    ...common,
    assessmentType: yup
      .string()
      .oneOf(["initial", "review"])
      .required()
      .label("Assessment type"),
    generalCondition: text.required().label("General condition"),
    vitals,
    painScore: yup.number().integer().min(0).max(10).label("Pain score"),
    mobility: yup.string().oneOf(["independent", "needs_assistance", "bedbound"]),
    mentalState: yup
      .string()
      .oneOf(["alert", "confused", "drowsy", "unresponsive"]),
    skinCondition: text,
    nutrition: text,
    fallRisk: risk,
    pressureSoreRisk: risk,
    summary: text,
    nextReviewDate: yup.date().nullable(),
  }),

  care_plan: yup.object({
    ...common,
    goals: yup
      .array()
      .of(
        yup.object({
          description: text.required().label("Goal"),
          targetDate: yup.date().nullable(),
        })
      )
      .min(1, "Add at least one goal")
      .required(),
    interventions: yup
      .array()
      .of(
        yup.object({
          task: text.required().label("Care task"),
          frequency: text.required().label("How often"),
          assignedTo: yup.string().oneOf(["nurse", "caregiver"]).required(),
        })
      )
      .min(1, "Add at least one care task")
      .required(),
    notes: text,
    reviewDate: yup.date().nullable(),
  }),

  nursing_note: yup.object({
    ...common,
    careGiven: text.required().label("Care given"),
    vitals,
    medicationsGiven: text,
    conditionChange: yup
      .string()
      .oneOf(["no_change", "improved", "deteriorated"]),
    conditionNotes: text,
  }),

  checklist: yup.object({
    ...common,
    tasks: yup
      .array()
      .of(
        yup.object({
          label: text.required(),
          status: yup
            .string()
            .oneOf(["done", "not_done", "refused", "not_needed"])
            .required(),
          note: text,
        })
      )
      .min(1, "Record at least one task")
      .required(),
    observations: text,
  }),

  handover: yup.object({
    ...common,
    shift: yup
      .string()
      .oneOf(["morning", "afternoon", "night"])
      .required()
      .label("Shift"),
    updates: text.required().label("Updates"),
    completedTasks: yup.array().of(text.required()),
    pendingTasks: yup.array().of(text.required()),
    importantNotes: text,
  }),

  incident: yup.object({
    ...common,
    incidentType: yup
      .string()
      .oneOf(["fall", "medication_error", "injury", "complaint", "other"])
      .required()
      .label("Incident type"),
    severity: yup
      .string()
      .oneOf(["minor", "moderate", "serious"])
      .required()
      .label("Severity"),
    description: text.required().label("What happened"),
    actionTaken: text,
  }),
};

export const updateCarePlanSchema = yup.object({
  goals: yup.array().of(
    yup.object({
      _id: objectId.required(),
      status: yup
        .string()
        .oneOf(["in_progress", "achieved", "stopped"])
        .required(),
    })
  ),
  end: yup.boolean(),
});

export const reviewIncidentSchema = yup.object({
  notes: text.required().label("Review notes"),
});
