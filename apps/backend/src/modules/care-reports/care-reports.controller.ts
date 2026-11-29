import { Request, Response } from "express";
import Patient from "../patients/patients.model";
import Visit from "../visits/visits.model";
import CareRecord from "../care-records/care-records.model";
import { MedicationDose } from "../medications/medications.model";
import patientService from "../patients/patients.service";
import { successResponse } from "../../utils/response";
import { getAdminFromReq } from "../../utils/request-helpers";
import { ForbiddenError } from "../../config/errors";
import { isClinician } from "../../utils/care-access";
import { trackCare } from "../../utils/care-audit";
import { env } from "../../config/env";
import {
  DAY,
  agencyDay,
  agencyDayRange,
  agencyTimeToDate,
  isDay,
} from "../../utils/care-time";

function rangeFrom(query: Request["query"]) {
  const to = isDay(query.to) ? query.to : agencyDay();
  const from = isDay(query.from)
    ? query.from
    : agencyDay(new Date(Date.now() - 29 * DAY));

  return { from, to, start: agencyTimeToDate(from), end: agencyDayRange(to).end };
}

const countBy = <T>(items: T[], key: (item: T) => string) =>
  items.reduce<Record<string, number>>((counts, item) => {
    const value = key(item);
    counts[value] = (counts[value] || 0) + 1;
    return counts;
  }, {});

export async function getAgencyReport(req: Request, res: Response) {
  const { from, to, start, end } = rangeFrom(req.query);
  const inRange = { $gte: start, $lt: end };

  const [
    activePatients,
    admitted,
    discharged,
    visits,
    records,
    doses,
    recordsPerDay,
  ] = await Promise.all([
    Patient.countDocuments({ status: "active" }),
    Patient.find({ admittedAt: inRange })
      .select("firstName lastName patientNumber admittedAt reasonForCare status")
      .sort({ admittedAt: -1 })
      .lean(),
    Patient.find({ "discharge.at": inRange })
      .select("firstName lastName patientNumber discharge")
      .sort({ "discharge.at": -1 })
      .lean(),
    Visit.find({ scheduledStart: inRange })
      .select("status staff checkIn.method")
      .populate("staff", "name")
      .lean(),
    CareRecord.find({ occurredAt: inRange })
      .select(
        "kind author occurredAt isLateEntry tasks incidentType severity incidentStatus description patient"
      )
      .populate("patient", "firstName lastName patientNumber")
      .lean(),
    MedicationDose.find({ scheduledFor: inRange }).select("status").lean(),
    CareRecord.aggregate([
      { $match: { occurredAt: inRange } },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m-%d",
              date: "$occurredAt",
              timezone: env.CARE_TIMEZONE,
            },
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
  ]);

  const visitsByStaff = Object.values(
    visits.reduce<Record<string, any>>((rows, visit) => {
      const staff = visit.staff as any;
      const key = String(staff?._id);
      rows[key] ||= { name: staff?.name || "Unknown", total: 0, completed: 0, missed: 0 };
      rows[key].total += 1;
      if (visit.status === "completed") rows[key].completed += 1;
      if (visit.status === "missed") rows[key].missed += 1;
      return rows;
    }, {})
  );

  const checklistTasks = Object.values(
    records
      .filter((record) => record.kind === "checklist")
      .flatMap((record) => record.tasks || [])
      .reduce<Record<string, any>>((rows, task: any) => {
        rows[task.label] ||= { label: task.label, done: 0, not_done: 0, refused: 0, not_needed: 0 };
        rows[task.label][task.status] += 1;
        return rows;
      }, {})
  );

  const recordsByStaff = Object.values(
    records.reduce<Record<string, any>>((rows, record) => {
      const key = String(record.author.id);
      rows[key] ||= { name: record.author.name, role: record.author.role, records: 0, lateEntries: 0 };
      rows[key].records += 1;
      if (record.isLateEntry) rows[key].lateEntries += 1;
      return rows;
    }, {})
  ).sort((a, b) => b.records - a.records);

  const incidents = records.filter((record) => record.kind === "incident");

  res.send(
    successResponse("Report fetched successfully", {
      from,
      to,
      patients: { active: activePatients, admitted, discharged },
      visits: {
        total: visits.length,
        byStatus: countBy(visits, (visit) => visit.status),
        gpsCheckIns: visits.filter((visit) => visit.checkIn?.method === "gps").length,
        byStaff: visitsByStaff,
      },
      tasks: {
        checklists: records.filter((record) => record.kind === "checklist").length,
        checklistTasks,
        medicationDoses: {
          given: 0,
          missed: 0,
          refused: 0,
          ...countBy(doses, (dose) => dose.status),
        },
      },
      incidents: {
        total: incidents.length,
        open: incidents.filter((incident) => incident.incidentStatus === "open").length,
        byType: countBy(incidents, (incident) => incident.incidentType),
        bySeverity: countBy(incidents, (incident) => incident.severity),
        list: incidents.map((incident) => ({
          _id: incident._id,
          occurredAt: incident.occurredAt,
          patient: incident.patient,
          incidentType: incident.incidentType,
          severity: incident.severity,
          incidentStatus: incident.incidentStatus,
          description: incident.description,
          reportedBy: incident.author.name,
        })),
      },
      activity: {
        totalRecords: records.length,
        lateEntries: records.filter((record) => record.isLateEntry).length,
        byKind: countBy(records, (record) => record.kind),
        byStaff: recordsByStaff,
        perDay: recordsPerDay.map((row) => ({ day: row._id, count: row.count })),
      },
    })
  );
}

export async function getPatientProgress(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  if (!isClinician(user)) throw new ForbiddenError();

  const patient = await patientService.assertAccess(user, req.params.id);
  const { from, to, start, end } = rangeFrom(req.query);
  const inRange = { $gte: start, $lt: end };

  const [records, doses, visits, carePlan] = await Promise.all([
    CareRecord.find({ patient: patient._id, occurredAt: inRange })
      .sort({ occurredAt: 1 })
      .lean(),
    MedicationDose.find({ patient: patient._id, scheduledFor: inRange })
      .select("status")
      .lean(),
    Visit.find({ patient: patient._id, scheduledStart: inRange })
      .select("status")
      .lean(),
    CareRecord.findOne({ patient: patient._id, kind: "care_plan" })
      .sort({ occurredAt: -1 })
      .lean(),
  ]);

  const tasks = records
    .filter((record) => record.kind === "checklist")
    .flatMap((record) => record.tasks || []);

  await trackCare(req, {
    action: "view",
    description: `Viewed the progress report of ${patient.firstName} ${patient.lastName}`,
    patient,
  });

  res.send(
    successResponse("Progress fetched successfully", {
      from,
      to,
      vitals: records
        .filter((record) => record.vitals || record.painScore !== undefined)
        .map((record) => ({
          occurredAt: record.occurredAt,
          ...record.vitals,
          painScore: record.painScore,
        })),
      assessments: records
        .filter((record) => record.kind === "assessment")
        .map((record) => ({
          _id: record._id,
          occurredAt: record.occurredAt,
          assessmentType: record.assessmentType,
          generalCondition: record.generalCondition,
          mobility: record.mobility,
          mentalState: record.mentalState,
          fallRisk: record.fallRisk,
          pressureSoreRisk: record.pressureSoreRisk,
          painScore: record.painScore,
          author: record.author,
        })),
      conditionChanges: countBy(
        records.filter((record) => record.kind === "nursing_note"),
        (record) => record.conditionChange || "no_change"
      ),
      goals: carePlan?.goals || [],
      medicationDoses: {
        given: 0,
        missed: 0,
        refused: 0,
        ...countBy(doses, (dose) => dose.status),
      },
      checklistTasks: {
        done: 0,
        not_done: 0,
        refused: 0,
        not_needed: 0,
        ...countBy(tasks, (task: any) => task.status),
      },
      visits: countBy(visits, (visit) => visit.status),
      incidents: records.filter((record) => record.kind === "incident").length,
    })
  );
}
