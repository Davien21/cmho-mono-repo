import { Request, Response } from "express";
import CareRecord, {
  CARE_RECORD_KINDS,
  CareRecordKind,
} from "./care-records.model";
import { careRecordSchemas } from "./care-records.validators";
import patientService from "../patients/patients.service";
import careAlertService from "../care-alerts/care-alerts.service";
import { successResponse } from "../../utils/response";
import { getAdminFromReq } from "../../utils/request-helpers";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from "../../config/errors";
import {
  CareUser,
  authorOf,
  isCareManager,
  isClinician,
} from "../../utils/care-access";
import { trackCare } from "../../utils/care-audit";
import { findAbnormalVitals } from "../../utils/care-clinical";
import { HOUR } from "../../utils/care-time";

const KIND_LABELS: Record<CareRecordKind, string> = {
  assessment: "an assessment",
  care_plan: "a care plan",
  nursing_note: "a nursing note",
  checklist: "a daily checklist",
  handover: "a shift handover",
  incident: "an incident report",
};

const SECTION_LABELS: Record<CareRecordKind, string> = {
  assessment: "assessments",
  care_plan: "care plans",
  nursing_note: "nursing notes",
  checklist: "daily checklists",
  handover: "shift handovers",
  incident: "incident reports",
};

// Each role sees and records only what its job needs.
const NURSE_ONLY: CareRecordKind[] = ["assessment", "nursing_note"];

const canRead = (user: CareUser, kind: CareRecordKind) =>
  isClinician(user) || !NURSE_ONLY.includes(kind);

const canWrite = (user: CareUser, kind: CareRecordKind) =>
  isClinician(user) || !(NURSE_ONLY.includes(kind) || kind === "care_plan");

const isKind = (value: unknown): value is CareRecordKind =>
  CARE_RECORD_KINDS.includes(value as CareRecordKind);

const fullName = (patient: { firstName: string; lastName: string }) =>
  `${patient.firstName} ${patient.lastName}`;

const readableKinds = (user: CareUser) =>
  CARE_RECORD_KINDS.filter((kind) => canRead(user, kind));

export async function listPatientRecords(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const patient = await patientService.assertAccess(user, req.params.id);
  const { kind, limit = "100" } = req.query as Record<string, string>;

  if (kind && (!isKind(kind) || !canRead(user, kind))) throw new ForbiddenError();

  const records = await CareRecord.find({
    patient: patient._id,
    kind: kind || { $in: readableKinds(user) },
  })
    .sort({ occurredAt: -1 })
    .limit(Math.min(parseInt(limit) || 100, 200))
    .lean();

  await trackCare(req, {
    action: "view",
    description: `Viewed the ${
      kind ? SECTION_LABELS[kind as CareRecordKind] : "care records"
    } of ${fullName(patient)}`,
    patient,
  });

  res.send(successResponse("Records fetched successfully", records));
}

// Incidents and handovers are also read across patients.
export async function listRecords(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const { kind, status, from, to, page = "1", limit = "50" } = req.query as Record<
    string,
    string
  >;

  if (!isKind(kind) || !canRead(user, kind)) throw new ForbiddenError();

  const filter: Record<string, any> = { kind };
  const patientIds = await patientService.accessibleIds(user);
  if (patientIds) filter.patient = { $in: patientIds };
  if (kind === "incident" && status) filter.incidentStatus = status;
  if (kind === "handover" && status === "unread") filter.acknowledgedAt = null;
  if (from || to) {
    filter.occurredAt = {
      ...(from && { $gte: new Date(from) }),
      ...(to && { $lte: new Date(to) }),
    };
  }

  const pageNumber = parseInt(page) || 1;
  const pageSize = Math.min(parseInt(limit) || 50, 100);

  const [data, total] = await Promise.all([
    CareRecord.find(filter)
      .sort({ occurredAt: -1 })
      .skip((pageNumber - 1) * pageSize)
      .limit(pageSize)
      .populate("patient", "firstName lastName patientNumber")
      .lean(),
    CareRecord.countDocuments(filter),
  ]);

  res.send(
    successResponse("Records fetched successfully", {
      data,
      total,
      page: pageNumber,
      limit: pageSize,
    })
  );
}

export async function createRecord(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const patient = await patientService.assertAccess(user, req.params.id);
  const { kind, ...body } = req.body as { kind: CareRecordKind } & Record<
    string,
    any
  >;

  if (!isKind(kind)) throw new BadRequestError("Unknown record type");
  if (!canWrite(user, kind)) throw new ForbiddenError();
  if (patient.status !== "active")
    throw new BadRequestError("This patient has been discharged");

  let fields: Record<string, any>;
  try {
    fields = await careRecordSchemas[kind].validate(body, { stripUnknown: true });
  } catch (error: any) {
    throw new BadRequestError(error?.errors?.[0] || "Invalid record");
  }

  const now = Date.now();
  const occurredAt = fields.occurredAt ? new Date(fields.occurredAt) : new Date();
  if (occurredAt.getTime() > now + 5 * 60 * 1000)
    throw new BadRequestError("The visit time cannot be in the future");

  if (kind === "care_plan") {
    await CareRecord.updateMany(
      { patient: patient._id, kind: "care_plan", planStatus: "active" },
      { planStatus: "ended", endedAt: new Date() }
    );
  }

  const record = await CareRecord.create({
    ...fields,
    kind,
    patient: patient._id,
    occurredAt,
    isLateEntry: !!fields.isLateEntry || now - occurredAt.getTime() > 2 * HOUR,
    author: authorOf(user),
  });

  const name = fullName(patient);

  if (kind === "incident") {
    await careAlertService.raise({
      type: "new_incident",
      severity: fields.severity === "minor" ? "medium" : "high",
      title: `New incident: ${String(fields.incidentType).replace(/_/g, " ")}`,
      message: `${user.name} reported a ${fields.severity} incident for ${name}: ${fields.description}`,
      patient: patient._id,
      staff: user._id,
      dedupeKey: `new_incident:${record._id}`,
    });
  }

  const abnormal = findAbnormalVitals(fields.vitals);
  if (abnormal.length) {
    await careAlertService.raise({
      type: "abnormal_vitals",
      severity: "high",
      title: "Abnormal vital signs",
      message: `${name}: ${abnormal.join(", ")}. Recorded by ${user.name}.`,
      patient: patient._id,
      staff: user._id,
      dedupeKey: `abnormal_vitals:${record._id}`,
    });
  }

  await trackCare(req, {
    action: "create",
    description: `Recorded ${KIND_LABELS[kind]} for ${name}`,
    patient,
    entity: { id: record._id, name: kind },
    metadata: { isLateEntry: record.isLateEntry },
  });

  res.send(successResponse("Record saved", record));
}

async function loadRecord(req: Request, kind: CareRecordKind) {
  const user = getAdminFromReq(req);
  const record = await CareRecord.findOne({ _id: req.params.id, kind });
  if (!record) throw new NotFoundError("Record not found");

  const patient = await patientService.assertAccess(user, record.patient);
  return { user, record, patient };
}

export async function updateCarePlan(req: Request, res: Response) {
  const { user, record, patient } = await loadRecord(req, "care_plan");
  if (!isClinician(user)) throw new ForbiddenError();

  const { goals = [], end } = req.body as {
    goals?: Array<{ _id: string; status: string }>;
    end?: boolean;
  };

  for (const update of goals) {
    const goal = record.goals.id(update._id);
    if (goal) goal.status = update.status;
  }
  if (end) {
    record.planStatus = "ended";
    record.endedAt = new Date();
  }
  await record.save();

  await trackCare(req, {
    action: "update",
    description: end
      ? `Ended the care plan of ${fullName(patient)}`
      : `Updated the care plan goals of ${fullName(patient)}`,
    patient,
    entity: { id: record._id, name: "care_plan" },
  });

  res.send(successResponse("Care plan updated", record));
}

export async function reviewIncident(req: Request, res: Response) {
  const { user, record, patient } = await loadRecord(req, "incident");
  if (!isCareManager(user)) throw new ForbiddenError();

  record.incidentStatus = "reviewed";
  record.reviewedBy = { id: user._id, name: user.name };
  record.reviewedAt = new Date();
  record.reviewNotes = req.body.notes;
  await record.save();

  await trackCare(req, {
    action: "update",
    description: `Reviewed an incident report for ${fullName(patient)}`,
    patient,
    entity: { id: record._id, name: "incident" },
  });

  res.send(successResponse("Incident reviewed", record));
}

export async function acknowledgeHandover(req: Request, res: Response) {
  const { user, record, patient } = await loadRecord(req, "handover");

  if (String(record.author.id) === String(user._id))
    throw new BadRequestError("The incoming staff member confirms a handover");
  if (record.acknowledgedAt)
    throw new BadRequestError("This handover has already been confirmed");

  record.acknowledgedBy = { id: user._id, name: user.name };
  record.acknowledgedAt = new Date();
  await record.save();

  await trackCare(req, {
    action: "update",
    description: `Confirmed a shift handover for ${fullName(patient)}`,
    patient,
    entity: { id: record._id, name: "handover" },
  });

  res.send(successResponse("Handover confirmed", record));
}
