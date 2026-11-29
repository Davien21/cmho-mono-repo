import { Request, Response } from "express";
import Medication, { MedicationDose } from "./medications.model";
import medicationService from "./medications.service";
import patientService from "../patients/patients.service";
import careAlertService from "../care-alerts/care-alerts.service";
import { successResponse, errorResponse } from "../../utils/response";
import { getAdminFromReq } from "../../utils/request-helpers";
import {
  BadRequestError,
  DuplicateError,
  ForbiddenError,
  NotFoundError,
} from "../../config/errors";
import { authorOf, isClinician } from "../../utils/care-access";
import { trackCare } from "../../utils/care-audit";
import { findAllergyClash } from "../../utils/care-clinical";
import {
  HOUR,
  agencyDateLabel,
  agencyDay,
  agencyTimeLabel,
  agencyTimeToDate,
  isDay,
} from "../../utils/care-time";

const fullName = (patient: { firstName: string; lastName: string }) =>
  `${patient.firstName} ${patient.lastName}`;

function clinicianFrom(req: Request) {
  const user = getAdminFromReq(req);
  if (!isClinician(user)) throw new ForbiddenError();
  return user;
}

export async function listMedications(req: Request, res: Response) {
  const user = clinicianFrom(req);
  const patient = await patientService.assertAccess(user, req.params.id);

  const medications = await Medication.find({ patient: patient._id })
    .sort({ status: 1, createdAt: -1 })
    .lean();

  await trackCare(req, {
    action: "view",
    description: `Viewed the medications of ${fullName(patient)}`,
    patient,
  });

  res.send(
    successResponse(
      "Medications fetched successfully",
      medications.map((medication) => ({
        ...medication,
        allergyClash: findAllergyClash(medication.name, patient.allergies),
      }))
    )
  );
}

export async function addMedication(req: Request, res: Response) {
  const user = clinicianFrom(req);
  const patient = await patientService.assertAccess(user, req.params.id);

  if (patient.status !== "active")
    throw new BadRequestError("This patient has been discharged");

  const { name, dose, route, times, startDate, endDate, instructions, prescribedBy } =
    req.body;
  const allergyOverrideReason = req.body.allergyOverrideReason?.trim();

  const allergyClash = findAllergyClash(name, patient.allergies);
  if (allergyClash && !allergyOverrideReason) {
    return res
      .status(409)
      .send(
        errorResponse(
          `${fullName(patient)} has a recorded allergy to ${allergyClash}. Give a reason to prescribe ${name} anyway.`,
          { allergyClash }
        )
      );
  }

  const medication = await Medication.create({
    patient: patient._id,
    name,
    dose,
    route,
    times: [...new Set<string>(times)].sort(),
    startDate: agencyTimeToDate(startDate),
    endDate: endDate ? agencyTimeToDate(endDate) : null,
    instructions,
    prescribedBy,
    allergyOverrideReason: allergyClash ? allergyOverrideReason : undefined,
    createdBy: { id: user._id, name: user.name },
  });

  await trackCare(req, {
    action: "create",
    description: `Added ${name} ${dose} to the medications of ${fullName(patient)}`,
    patient,
    entity: { id: medication._id, name: "medication" },
    metadata: allergyClash ? { allergyClash, allergyOverrideReason } : undefined,
  });

  res.send(successResponse("Medication added", medication));
}

export async function stopMedication(req: Request, res: Response) {
  const user = clinicianFrom(req);
  const medication = await Medication.findById(req.params.id);
  if (!medication) throw new NotFoundError("Medication not found");

  const patient = await patientService.assertAccess(user, medication.patient);

  if (medication.status === "stopped")
    throw new BadRequestError("This medication is already stopped");

  medication.status = "stopped";
  medication.stoppedAt = new Date();
  medication.stopReason = req.body.reason;
  await medication.save();

  await trackCare(req, {
    action: "update",
    description: `Stopped ${medication.name} for ${fullName(patient)}`,
    patient,
    entity: { id: medication._id, name: "medication" },
    metadata: { reason: req.body.reason },
  });

  res.send(successResponse("Medication stopped", medication));
}

export async function getSchedule(req: Request, res: Response) {
  const user = clinicianFrom(req);
  const patient = await patientService.assertAccess(user, req.params.id);
  const day = isDay(req.query.date) ? req.query.date : agencyDay();

  const slots = await medicationService.schedule(patient._id, day);

  res.send(successResponse("Schedule fetched successfully", { day, slots }));
}

export async function recordDose(req: Request, res: Response) {
  const user = clinicianFrom(req);
  const medication = await Medication.findById(req.params.id);
  if (!medication) throw new NotFoundError("Medication not found");

  const patient = await patientService.assertAccess(user, medication.patient);
  const scheduledFor = new Date(req.body.scheduledFor);
  const { status, note } = req.body;

  const isScheduledSlot = medicationService
    .slotsFor(medication, agencyDay(scheduledFor))
    .some((slot) => slot.getTime() === scheduledFor.getTime());
  if (!isScheduledSlot)
    throw new BadRequestError("That time is not on this medication's schedule");

  if (scheduledFor.getTime() > Date.now() + HOUR)
    throw new BadRequestError("This dose is not due yet");

  if (status !== "given" && !note?.trim())
    throw new BadRequestError("Say why the dose was not given");

  let dose;
  try {
    dose = await MedicationDose.create({
      medication: medication._id,
      patient: medication.patient,
      scheduledFor,
      status,
      note,
      recordedBy: authorOf(user),
    });
  } catch (error: any) {
    if (error?.code === 11000)
      throw new DuplicateError("This dose has already been recorded");
    throw error;
  }

  const when = `${agencyTimeLabel(scheduledFor)} on ${agencyDateLabel(scheduledFor)}`;

  if (status !== "given") {
    await careAlertService.raise({
      type: "missed_medication",
      severity: "high",
      title: status === "refused" ? "Medication refused" : "Medication missed",
      message: `${medication.name} ${medication.dose}, due at ${when} for ${fullName(
        patient
      )}, was ${status}. ${user.name} wrote: ${note}`,
      patient: patient._id,
      staff: user._id,
      dedupeKey: `missed_medication:${medication._id}:${scheduledFor.toISOString()}`,
    });
  }

  await trackCare(req, {
    action: "create",
    description: `Marked ${medication.name} (${when}) as ${status} for ${fullName(patient)}`,
    patient,
    entity: { id: dose._id, name: "medication-dose" },
  });

  res.send(successResponse("Dose recorded", dose));
}
