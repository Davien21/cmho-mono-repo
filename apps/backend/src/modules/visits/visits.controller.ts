import { Request, Response } from "express";
import mongoose from "mongoose";
import Visit from "./visits.model";
import Patient from "../patients/patients.model";
import patientService from "../patients/patients.service";
import { successResponse } from "../../utils/response";
import { getAdminFromReq } from "../../utils/request-helpers";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from "../../config/errors";
import { isCareManager } from "../../utils/care-access";
import { trackCare } from "../../utils/care-audit";
import { HOUR, agencyDateLabel, agencyTimeLabel } from "../../utils/care-time";
import messagingService, {
  generateCode,
  hashCode,
} from "../../services/messaging.service";

const CODE_LIFETIME_MS = 10 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 3;

const PATIENT_FIELDS = "firstName lastName patientNumber address phone";
const STAFF_FIELDS = "name roles phone";

const fullName = (patient: { firstName: string; lastName: string }) =>
  `${patient.firstName} ${patient.lastName}`;

const when = (date: Date) => `${agencyTimeLabel(date)} on ${agencyDateLabel(date)}`;

async function assertStaffFree(
  staffId: string | mongoose.Types.ObjectId,
  start: Date,
  end: Date,
  excludeVisitId?: mongoose.Types.ObjectId
) {
  const clash = await Visit.findOne({
    staff: staffId,
    _id: { $ne: excludeVisitId },
    status: { $in: ["scheduled", "in_progress"] },
    scheduledStart: { $lt: end },
    scheduledEnd: { $gt: start },
  })
    .populate("patient", "firstName lastName")
    .lean();

  if (clash)
    throw new BadRequestError(
      `This staff member already has a visit to ${fullName(
        clash.patient as any
      )} at ${when(clash.scheduledStart)}`
    );
}

async function ensureAssigned(
  patientId: mongoose.Types.ObjectId,
  staffId: string,
  req: Request
) {
  const user = getAdminFromReq(req);
  await Patient.updateOne(
    { _id: patientId, "assignedStaff.staff": { $ne: staffId } },
    {
      $push: {
        assignedStaff: {
          staff: staffId,
          assignedAt: new Date(),
          assignedBy: { id: user._id, name: user.name },
        },
      },
    }
  );
}

export async function listVisits(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const { from, to, staff, patient, status } = req.query as Record<string, string>;

  const filter: Record<string, any> = {};
  if (!isCareManager(user)) filter.staff = user._id;
  else if (staff) filter.staff = staff;
  if (patient) filter.patient = patient;
  if (status) filter.status = status;
  if (from || to) {
    filter.scheduledStart = {
      ...(from && { $gte: new Date(from) }),
      ...(to && { $lt: new Date(to) }),
    };
  }

  const visits = await Visit.find(filter)
    .sort({ scheduledStart: 1 })
    .limit(500)
    .populate("patient", PATIENT_FIELDS)
    .populate("staff", STAFF_FIELDS)
    .lean();

  res.send(successResponse("Visits fetched successfully", visits));
}

export async function scheduleVisit(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const { patient: patientId, staff: staffId, purpose } = req.body;
  const scheduledStart = new Date(req.body.scheduledStart);
  const scheduledEnd = new Date(req.body.scheduledEnd);

  const patient = await Patient.findById(patientId);
  if (!patient) throw new NotFoundError("Patient not found");
  if (patient.status !== "active")
    throw new BadRequestError("This patient has been discharged");

  await patientService.assertAssignable([staffId]);
  await assertStaffFree(staffId, scheduledStart, scheduledEnd);

  const visit = await Visit.create({
    patient: patient._id,
    staff: staffId,
    scheduledStart,
    scheduledEnd,
    purpose,
    createdBy: { id: user._id, name: user.name },
  });
  await ensureAssigned(patient._id, staffId, req);

  await trackCare(req, {
    action: "create",
    description: `Scheduled a visit to ${fullName(patient)} for ${when(scheduledStart)}`,
    patient,
    entity: { id: visit._id, name: "visit" },
    metadata: { staffId },
  });

  res.send(successResponse("Visit scheduled", visit));
}

export async function updateVisit(req: Request, res: Response) {
  const visit = await Visit.findById(req.params.id);
  if (!visit) throw new NotFoundError("Visit not found");

  const patient = await Patient.findById(visit.patient);
  if (!patient) throw new NotFoundError("Patient not found");

  const { staff, purpose, status, cancelReason, manualNote } = req.body;
  let description = `Changed the visit to ${fullName(patient)} on ${agencyDateLabel(
    visit.scheduledStart
  )}`;

  if (status === "cancelled") {
    if (!["scheduled", "missed"].includes(visit.status))
      throw new BadRequestError("Only a visit that has not started can be cancelled");
    if (!cancelReason) throw new BadRequestError("Say why the visit is cancelled");

    visit.status = "cancelled";
    visit.cancelReason = cancelReason;
    description = `Cancelled the visit to ${fullName(patient)} on ${agencyDateLabel(
      visit.scheduledStart
    )}`;
  } else if (status === "completed") {
    if (!["scheduled", "missed", "in_progress"].includes(visit.status))
      throw new BadRequestError("This visit is already closed");
    if (!manualNote)
      throw new BadRequestError("Say how you know the visit took place");

    visit.status = "completed";
    visit.manualNote = manualNote;
    description = `Marked the visit to ${fullName(patient)} on ${agencyDateLabel(
      visit.scheduledStart
    )} as completed`;
  } else {
    if (visit.status !== "scheduled")
      throw new BadRequestError("Only a visit that has not started can be changed");

    if (staff && String(staff) !== String(visit.staff)) {
      await patientService.assertAssignable([staff]);
      visit.staff = staff;
      await ensureAssigned(patient._id, staff, req);
    }
    if (req.body.scheduledStart)
      visit.scheduledStart = new Date(req.body.scheduledStart);
    if (req.body.scheduledEnd) visit.scheduledEnd = new Date(req.body.scheduledEnd);
    if (visit.scheduledEnd <= visit.scheduledStart)
      throw new BadRequestError("The visit must end after it starts");
    if (purpose !== undefined) visit.purpose = purpose;

    await assertStaffFree(
      visit.staff,
      visit.scheduledStart,
      visit.scheduledEnd,
      visit._id
    );
  }

  await visit.save();

  await trackCare(req, {
    action: "update",
    description,
    patient,
    entity: { id: visit._id, name: "visit" },
  });

  res.send(successResponse("Visit updated", visit));
}

async function loadOwnVisit(req: Request, withCode = false) {
  const user = getAdminFromReq(req);
  const query = Visit.findById(req.params.id);
  if (withCode) query.select("+checkInCode");

  const visit = await query;
  if (!visit) throw new NotFoundError("Visit not found");
  if (String(visit.staff) !== String(user._id))
    throw new ForbiddenError("Only the staff member on this visit can do that");

  const patient = await Patient.findById(visit.patient);
  if (!patient) throw new NotFoundError("Patient not found");

  return { user, visit, patient };
}

function assertCanCheckIn(visit: { status: string; scheduledStart: Date }) {
  if (!["scheduled", "missed"].includes(visit.status))
    throw new BadRequestError("This visit has already been started or closed");
  if (visit.scheduledStart.getTime() - Date.now() > HOUR)
    throw new BadRequestError(
      "You can check in from one hour before the visit starts"
    );
}

export async function sendCheckInCode(req: Request, res: Response) {
  const { visit, patient } = await loadOwnVisit(req, true);
  assertCanCheckIn(visit);

  const toFamily = req.body.recipient === "emergency_contact";
  const phone = toFamily ? patient.emergencyContact.phone : patient.phone;
  const code = generateCode();

  const delivery = await messagingService.sendCode({
    code,
    phone,
    sms: `Your home care visit code is ${code}. Give it to your care worker when they arrive.`,
  });

  visit.checkInCode = {
    hash: hashCode(code, String(visit._id)),
    expiresAt: new Date(Date.now() + CODE_LIFETIME_MS),
    attempts: 0,
    sentTo: delivery.sentTo,
  };
  await visit.save();

  res.send(
    successResponse(
      delivery.delivered || delivery.demoCode
        ? "Code sent"
        : "The code could not be sent. Check in with your location instead.",
      {
        ...delivery,
        recipientName: toFamily ? patient.emergencyContact.name : fullName(patient),
      }
    )
  );
}

export async function checkIn(req: Request, res: Response) {
  const { visit, patient } = await loadOwnVisit(req, true);
  assertCanCheckIn(visit);

  const { code, location, codeFailureReason } = req.body;

  if (code) {
    const pending = visit.checkInCode;
    if (!pending || pending.expiresAt < new Date())
      throw new BadRequestError("This code has expired. Send a new one.");
    if (pending.attempts >= MAX_CODE_ATTEMPTS)
      throw new BadRequestError(
        "Too many wrong codes. Check in with your location instead."
      );

    if (pending.hash !== hashCode(code, String(visit._id))) {
      pending.attempts += 1;
      await visit.save();
      throw new BadRequestError("That code is not correct");
    }

    visit.checkIn = { at: new Date(), method: "code", location: location || null };
  } else {
    if (!location)
      throw new BadRequestError(
        "Enter the code, or allow location access to check in without it"
      );

    visit.checkIn = {
      at: new Date(),
      method: "gps",
      location,
      codeFailureReason: codeFailureReason || "Code not received",
    };
  }

  visit.status = "in_progress";
  visit.checkInCode = null;
  await visit.save();

  await trackCare(req, {
    action: "update",
    description: `Checked in to the visit to ${fullName(patient)} ${
      visit.checkIn.method === "code" ? "with the patient's code" : "by GPS location"
    }`,
    patient,
    entity: { id: visit._id, name: "visit" },
  });

  res.send(successResponse("Checked in", visit));
}

export async function checkOut(req: Request, res: Response) {
  const { visit, patient } = await loadOwnVisit(req);

  if (visit.status !== "in_progress")
    throw new BadRequestError("Check in to this visit before checking out");

  const { location, locationError, signature, signerName, signerRelationship } =
    req.body;
  if (!location && !locationError)
    throw new BadRequestError("Allow location access to check out");

  visit.checkOut = {
    at: new Date(),
    location: location || null,
    locationError: location ? undefined : locationError,
    signature,
    signerName,
    signerRelationship,
  };
  visit.status = "completed";
  await visit.save();

  await trackCare(req, {
    action: "update",
    description: `Checked out of the visit to ${fullName(
      patient
    )}; signed by ${signerName} (${signerRelationship})`,
    patient,
    entity: { id: visit._id, name: "visit" },
  });

  res.send(successResponse("Checked out", visit));
}
