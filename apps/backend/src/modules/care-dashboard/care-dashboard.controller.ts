import { Request, Response } from "express";
import mongoose from "mongoose";
import Patient from "../patients/patients.model";
import Visit from "../visits/visits.model";
import CareRecord from "../care-records/care-records.model";
import CareAlert from "../care-alerts/care-alerts.model";
import Admin from "../admins/admins.model";
import { CARE_ROLES } from "../admins/admins.types";
import ActivityRecord from "../activity-tracking/activity-tracking.model";
import activityTrackingService from "../activity-tracking/activity-tracking.service";
import careAlertService from "../care-alerts/care-alerts.service";
import medicationService from "../medications/medications.service";
import patientService from "../patients/patients.service";
import sessionService from "../sessions/sessions.service";
import { successResponse } from "../../utils/response";
import { getAdminFromReq } from "../../utils/request-helpers";
import { isClinician } from "../../utils/care-access";
import { DAY, agencyDay, agencyDayRange } from "../../utils/care-time";

const PATIENT_FIELDS = "firstName lastName patientNumber address phone";

export async function getDashboard(_req: Request, res: Response) {
  await careAlertService.sweep();

  const day = agencyDay();
  const { start, end } = agencyDayRange(day);
  const today = { $gte: start, $lt: end };

  const [
    activePatients,
    visits,
    records,
    alerts,
    activeAlerts,
    openIncidents,
    activity,
    staff,
  ] = await Promise.all([
    Patient.countDocuments({ status: "active" }),
    Visit.find({ scheduledStart: today })
      .sort({ scheduledStart: 1 })
      .populate("patient", PATIENT_FIELDS)
      .populate("staff", "name roles")
      .lean(),
    CareRecord.find({ createdAt: today })
      .select("kind patient author occurredAt visit")
      .lean(),
    CareAlert.find({ status: "active" })
      .sort({ createdAt: -1 })
      .limit(8)
      .populate("patient", "firstName lastName")
      .populate("staff", "name")
      .lean(),
    CareAlert.countDocuments({ status: "active" }),
    CareRecord.countDocuments({ kind: "incident", incidentStatus: "open" }),
    ActivityRecord.find({
      module: "care",
      "metadata.action": { $in: ["create", "update"] },
    })
      .sort({ createdAt: -1 })
      .limit(15)
      .lean(),
    Admin.find({ roles: { $in: CARE_ROLES }, status: "active" })
      .select("name roles staff.availability")
      .sort({ name: 1 })
      .lean(),
  ]);

  const sessions = await sessionService.activeForAdmins(
    staff.map((member) => member._id)
  );
  const lastSeen = new Map<string, Date>();
  for (const session of sessions) {
    const key = String(session.admin);
    if (!lastSeen.has(key)) lastSeen.set(key, session.lastSeenAt);
  }

  const noted = new Set(
    records
      .filter((record) => ["nursing_note", "checklist"].includes(record.kind))
      .map((record) => `${record.patient}:${record.author.id}`)
  );
  const visitsWithNotes = visits.map((visit) => ({
    ...visit,
    documented: noted.has(
      `${(visit.patient as any)?._id}:${(visit.staff as any)?._id}`
    ),
  }));

  const count = (status: string) =>
    visits.filter((visit) => visit.status === status).length;
  const onVisit = new Map(
    visits
      .filter((visit) => visit.status === "in_progress")
      .map((visit) => [String((visit.staff as any)?._id), visit])
  );

  res.send(
    successResponse("Dashboard fetched successfully", {
      day,
      stats: {
        activePatients,
        visitsToday: visits.length,
        visitsScheduled: count("scheduled"),
        visitsInProgress: count("in_progress"),
        visitsCompleted: count("completed"),
        visitsMissed: count("missed"),
        recordsToday: records.length,
        openIncidents,
        activeAlerts,
      },
      visits: visitsWithNotes,
      alerts,
      activity,
      staff: staff.map((member) => {
        const visit = onVisit.get(String(member._id));
        const patient = visit?.patient as any;
        return {
          _id: member._id,
          name: member.name,
          roles: member.roles,
          availability: member.staff?.availability || "available",
          lastSeenAt: lastSeen.get(String(member._id)) || null,
          currentVisit: visit
            ? {
                _id: visit._id,
                patientName: `${patient?.firstName} ${patient?.lastName}`,
                checkedInAt: visit.checkIn?.at,
              }
            : null,
        };
      }),
    })
  );
}

export async function getMyDay(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const day = agencyDay();
  const { start, end } = agencyDayRange(day);

  const patients = await Patient.find({
    "assignedStaff.staff": user._id,
    status: "active",
  })
    .select(`${PATIENT_FIELDS} allergies reasonForCare`)
    .sort({ lastName: 1 })
    .lean();
  const patientIds = patients.map((patient) => patient._id);

  const [visits, handovers, schedules] = await Promise.all([
    Visit.find({ staff: user._id, scheduledStart: { $gte: start, $lt: end } })
      .sort({ scheduledStart: 1 })
      .populate("patient", PATIENT_FIELDS)
      .lean(),
    CareRecord.find({
      kind: "handover",
      patient: { $in: patientIds },
      "author.id": { $ne: user._id },
      acknowledgedAt: null,
      occurredAt: { $gt: new Date(Date.now() - 3 * DAY) },
    })
      .sort({ occurredAt: -1 })
      .populate("patient", "firstName lastName patientNumber")
      .lean(),
    isClinician(user)
      ? Promise.all(
          patients.map(async (patient) =>
            (await medicationService.schedule(patient._id, day))
              .filter((slot) => ["due", "overdue"].includes(slot.state))
              .map((slot) => ({
                ...slot,
                patient: {
                  _id: patient._id,
                  firstName: patient.firstName,
                  lastName: patient.lastName,
                },
              }))
          )
        )
      : [],
  ]);

  res.send(
    successResponse("My day fetched successfully", {
      day,
      visits,
      patients,
      handovers,
      dueMedications: schedules.flat(),
    })
  );
}

export async function getCareActivity(req: Request, res: Response) {
  const { staff, patient, action, from, to, search, page = "1", limit = "30" } =
    req.query as Record<string, string>;

  const extraFilter: Record<string, any> = { module: "care" };
  if (staff && mongoose.isValidObjectId(staff))
    extraFilter["performer.id"] = new mongoose.Types.ObjectId(staff);
  if (patient) extraFilter["metadata.patientId"] = patient;
  if (action) extraFilter["metadata.action"] = action;
  if (from || to) {
    extraFilter.createdAt = {
      ...(from && { $gte: new Date(from) }),
      ...(to && { $lte: new Date(to) }),
    };
  }

  const activity = await activityTrackingService.list({
    extraFilter,
    search,
    page: parseInt(page) || 1,
    limit: Math.min(parseInt(limit) || 30, 100),
  });

  res.send(successResponse("Activity fetched successfully", activity));
}

// Lets the portal show a patient's name in pickers without opening their record.
export async function listPatientNames(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const patients = await Patient.find(patientService.scopeFor(user))
    .select("firstName lastName patientNumber status")
    .sort({ lastName: 1 })
    .lean();

  res.send(successResponse("Patients fetched successfully", patients));
}
