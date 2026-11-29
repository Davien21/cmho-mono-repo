import { Request, Response } from "express";
import patientService from "./patients.service";
import Visit from "../visits/visits.model";
import Medication from "../medications/medications.model";
import { successResponse } from "../../utils/response";
import { getAdminFromReq } from "../../utils/request-helpers";
import { BadRequestError } from "../../config/errors";
import { trackCare } from "../../utils/care-audit";

const fullName = (patient: { firstName: string; lastName: string }) =>
  `${patient.firstName} ${patient.lastName}`;

const EDITABLE_FIELDS = [
  "firstName",
  "lastName",
  "gender",
  "address",
  "phone",
  "emergencyContact",
  "reasonForCare",
  "hospitalDischarge",
  "allergies",
  "conditions",
  "healthNotes",
];

const editableFields = (body: Record<string, any>) =>
  Object.fromEntries(
    EDITABLE_FIELDS.filter((key) => body[key] !== undefined).map((key) => [
      key,
      body[key],
    ])
  );

function birthDateFrom(body: { dateOfBirth?: string; age?: number }) {
  if (body.dateOfBirth)
    return { dateOfBirth: new Date(body.dateOfBirth), dobEstimated: false };
  if (body.age === undefined) return {};

  const year = new Date().getFullYear() - Number(body.age);
  return { dateOfBirth: new Date(Date.UTC(year, 0, 1)), dobEstimated: true };
}

export async function listPatients(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const { status, search, page = "1", limit = "50" } = req.query as Record<
    string,
    string
  >;

  const patients = await patientService.list(user, {
    status,
    search,
    page: parseInt(page),
    limit: parseInt(limit),
  });

  res.send(successResponse("Patients fetched successfully", patients));
}

export async function registerPatient(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const patient = await patientService.create({
    ...editableFields(req.body),
    ...birthDateFrom(req.body),
    createdBy: { id: user._id, name: user.name },
  });

  await trackCare(req, {
    action: "create",
    description: `Registered patient ${fullName(patient)}`,
    patient,
  });

  res.send(successResponse("Patient registered", patient));
}

export async function getPatient(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const patient = await patientService.getAccessible(user, req.params.id);

  await trackCare(req, {
    action: "view",
    description: `Viewed the record of ${fullName(patient)}`,
    patient,
  });

  res.send(successResponse("Patient fetched successfully", patient));
}

export async function updatePatient(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const patient = await patientService.getAccessible(user, req.params.id);
  patient.set({ ...editableFields(req.body), ...birthDateFrom(req.body) });
  const changedFields = patient.modifiedPaths({ includeChildren: false });
  await patient.save();

  await trackCare(req, {
    action: "update",
    description: `Updated the details of ${fullName(patient)}`,
    patient,
    metadata: { changedFields },
  });

  res.send(successResponse("Patient updated", patient));
}

export async function dischargePatient(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const patient = await patientService.getAccessible(user, req.params.id);

  if (patient.status === "discharged")
    throw new BadRequestError("This patient is already discharged");

  const now = new Date();
  patient.status = "discharged";
  patient.discharge = {
    at: now,
    by: { id: user._id, name: user.name },
    reason: req.body.reason,
    summary: req.body.summary,
  };
  await patient.save();

  await Promise.all([
    Visit.updateMany(
      { patient: patient._id, status: "scheduled", scheduledStart: { $gt: now } },
      { status: "cancelled", cancelReason: "Patient discharged" }
    ),
    Medication.updateMany(
      { patient: patient._id, status: "active" },
      { status: "stopped", stoppedAt: now, stopReason: "Patient discharged" }
    ),
  ]);

  await trackCare(req, {
    action: "update",
    description: `Discharged ${fullName(patient)}`,
    patient,
    metadata: { reason: req.body.reason },
  });

  res.send(successResponse("Patient discharged", patient));
}

export async function readmitPatient(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const patient = await patientService.getAccessible(user, req.params.id);

  if (patient.status === "active")
    throw new BadRequestError("This patient is already receiving care");

  patient.status = "active";
  patient.admittedAt = new Date();
  patient.discharge = null;
  await patient.save();

  await trackCare(req, {
    action: "update",
    description: `Readmitted ${fullName(patient)}`,
    patient,
  });

  res.send(successResponse("Patient readmitted", patient));
}

export async function setAssignments(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const patient = await patientService.setAssignments(
    req.params.id,
    req.body.staffIds,
    user
  );

  await trackCare(req, {
    action: "update",
    description: `Changed the staff assigned to ${fullName(patient)}`,
    patient,
    metadata: { staffIds: req.body.staffIds },
  });

  res.send(successResponse("Assigned staff updated", patient));
}
