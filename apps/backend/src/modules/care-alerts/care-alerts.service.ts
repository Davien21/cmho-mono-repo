import mongoose from "mongoose";
import CareAlert, { CareAlertType, ICareAlert } from "./care-alerts.model";
import Visit from "../visits/visits.model";
import Medication, { MedicationDose } from "../medications/medications.model";
import CareRecord from "../care-records/care-records.model";
import Admin from "../admins/admins.model";
import { AdminRole } from "../admins/admins.types";
import medicationService from "../medications/medications.service";
import messagingService from "../../services/messaging.service";
import { careAlertEmail } from "../../services/email-templates";
import logger from "../../config/logger";
import {
  DAY,
  HOUR,
  agencyDateLabel,
  agencyDay,
  agencyTimeLabel,
} from "../../utils/care-time";

type Id = string | mongoose.Types.ObjectId;

const MINUTE = 60 * 1000;
const SWEEP_INTERVAL_MS = 30 * 1000;
const VISIT_GRACE_MS = 30 * MINUTE;
const MEDICATION_GRACE_MS = 60 * MINUTE;
const NOTE_GRACE_MS = 2 * HOUR;
const LICENCE_WARNING_MS = 30 * DAY;

interface NewAlert {
  type: CareAlertType;
  severity: ICareAlert["severity"];
  title: string;
  message: string;
  patient?: Id | null;
  staff?: Id | null;
  dedupeKey: string;
}

const patientName = (patient: any) =>
  patient ? `${patient.firstName} ${patient.lastName}` : "a patient";

class CareAlertService {
  private lastSweepAt = 0;

  async raise(alert: NewAlert) {
    try {
      const created = await CareAlert.create(alert);
      if (alert.severity === "high") void this.emailManagers(alert);
      return created;
    } catch (error: any) {
      if (error?.code === 11000) return null;
      throw error;
    }
  }

  private async emailManagers(alert: NewAlert) {
    if (!messagingService.canDeliver("email")) return;

    const managers = await Admin.find({
      status: "active",
      roles: { $in: [AdminRole.CARE_ADMIN, AdminRole.CLINICAL_MANAGER] },
    })
      .select("email")
      .lean();

    if (managers.length)
      await messagingService.sendEmail(
        managers.map((manager) => manager.email),
        careAlertEmail(alert.title, alert.message)
      );
  }

  // Time-based alerts have no event to hang on, so they are worked out when a
  // manager looks at the dashboard or alerts, at most once per interval.
  async sweep() {
    if (Date.now() - this.lastSweepAt < SWEEP_INTERVAL_MS) return;
    this.lastSweepAt = Date.now();

    try {
      await Promise.all([
        this.checkVisits(),
        this.checkMedications(),
        this.checkNotes(),
        this.checkLicences(),
      ]);
    } catch (error) {
      logger.error(`Care alert checks failed: ${(error as Error).message}`);
    }
  }

  private async checkVisits() {
    const now = Date.now();
    const visits = await Visit.find({
      status: "scheduled",
      scheduledStart: { $lt: new Date(now - VISIT_GRACE_MS) },
    })
      .populate("patient", "firstName lastName")
      .populate("staff", "name")
      .lean();

    for (const visit of visits) {
      const ended = visit.scheduledEnd.getTime() < now;
      if (ended) await Visit.updateOne({ _id: visit._id }, { status: "missed" });

      const staff = visit.staff as any;
      await this.raise({
        type: "missed_visit",
        severity: "high",
        title: ended ? "Missed visit" : "Visit not started",
        message: `${staff?.name || "Staff"} has not checked in for the ${agencyTimeLabel(
          visit.scheduledStart
        )} visit to ${patientName(visit.patient)} on ${agencyDateLabel(
          visit.scheduledStart
        )}.`,
        patient: (visit.patient as any)?._id,
        staff: staff?._id,
        dedupeKey: `missed_visit:${visit._id}`,
      });
    }
  }

  private async checkMedications() {
    const now = Date.now();
    const medications = await Medication.find({ status: "active" })
      .populate("patient", "firstName lastName status")
      .lean();

    const days = [agencyDay(new Date(now - DAY)), agencyDay(new Date(now))];
    const overdue = medications.flatMap((medication) =>
      days
        .flatMap((day) => medicationService.slotsFor(medication, day))
        .filter(
          (slot) =>
            slot.getTime() < now - MEDICATION_GRACE_MS &&
            slot.getTime() > now - 36 * HOUR
        )
        .map((slot) => ({ medication, slot }))
    );

    if (!overdue.length) return;

    const doses = await MedicationDose.find({
      medication: { $in: overdue.map(({ medication }) => medication._id) },
      scheduledFor: { $gt: new Date(now - 36 * HOUR) },
    })
      .select("medication scheduledFor")
      .lean();
    const recorded = new Set(
      doses.map((dose) => `${dose.medication}:${dose.scheduledFor.toISOString()}`)
    );

    for (const { medication, slot } of overdue) {
      const patient = medication.patient as any;
      if (patient?.status !== "active") continue;
      if (recorded.has(`${medication._id}:${slot.toISOString()}`)) continue;

      await this.raise({
        type: "missed_medication",
        severity: "high",
        title: "Medication not recorded",
        message: `${medication.name} ${medication.dose}, due at ${agencyTimeLabel(
          slot
        )} on ${agencyDateLabel(slot)} for ${patientName(patient)}, has not been recorded.`,
        patient: patient._id,
        dedupeKey: `missed_medication:${medication._id}:${slot.toISOString()}`,
      });
    }
  }

  private async checkNotes() {
    const now = Date.now();
    const visits = await Visit.find({
      status: "completed",
      "checkOut.at": {
        $lt: new Date(now - NOTE_GRACE_MS),
        $gt: new Date(now - 3 * DAY),
      },
    })
      .populate("patient", "firstName lastName")
      .populate("staff", "name")
      .lean();

    if (!visits.length) return;

    const known = await CareAlert.find({
      dedupeKey: { $in: visits.map((visit) => `overdue_note:${visit._id}`) },
    })
      .select("dedupeKey")
      .lean();
    const alreadyRaised = new Set(known.map((alert) => alert.dedupeKey));

    for (const visit of visits) {
      const dedupeKey = `overdue_note:${visit._id}`;
      if (alreadyRaised.has(dedupeKey) || !visit.checkIn || !visit.checkOut) continue;

      const staff = visit.staff as any;
      const patient = visit.patient as any;
      const documented = await CareRecord.exists({
        patient: patient?._id,
        "author.id": staff?._id,
        kind: { $in: ["nursing_note", "checklist"] },
        $or: [
          { visit: visit._id },
          {
            occurredAt: {
              $gte: new Date(visit.checkIn.at.getTime() - 30 * MINUTE),
              $lte: new Date(visit.checkOut.at.getTime() + 30 * MINUTE),
            },
          },
        ],
      });
      if (documented) continue;

      await this.raise({
        type: "overdue_note",
        severity: "medium",
        title: "Visit note overdue",
        message: `${staff?.name || "Staff"} has not recorded a note for the visit to ${patientName(
          patient
        )} that ended at ${agencyTimeLabel(visit.checkOut.at)} on ${agencyDateLabel(
          visit.checkOut.at
        )}.`,
        patient: patient?._id,
        staff: staff?._id,
        dedupeKey,
      });
    }
  }

  private async checkLicences() {
    const now = Date.now();
    const staff = await Admin.find({
      status: "active",
      "staff.licenceExpiry": { $ne: null, $lt: new Date(now + LICENCE_WARNING_MS) },
    })
      .select("name staff")
      .lean();

    for (const member of staff) {
      const expiry = member.staff!.licenceExpiry!;
      const expired = expiry.getTime() < now;

      await this.raise({
        type: "licence_expiring",
        severity: expired ? "high" : "medium",
        title: expired ? "Nursing licence expired" : "Nursing licence expiring soon",
        message: `${member.name}'s licence ${member.staff!.licenceNumber || ""} ${
          expired ? "expired" : "expires"
        } on ${agencyDateLabel(expiry)}.`.replace(/\s+/g, " "),
        staff: member._id,
        dedupeKey: `licence:${member._id}:${expiry.toISOString()}:${
          expired ? "expired" : "soon"
        }`,
      });
    }
  }

  async list(options: {
    status?: string;
    type?: string;
    page: number;
    limit: number;
  }) {
    const { status, type, page, limit } = options;
    const filter: Record<string, any> = {};
    if (status) filter.status = status;
    if (type) filter.type = type;

    const [data, total, activeCount] = await Promise.all([
      CareAlert.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("patient", "firstName lastName patientNumber")
        .populate("staff", "name")
        .lean(),
      CareAlert.countDocuments(filter),
      CareAlert.countDocuments({ status: "active" }),
    ]);

    return { data, total, page, limit, activeCount };
  }

  acknowledge(id: Id, user: { _id: Id; name: string }) {
    return CareAlert.findOneAndUpdate(
      { _id: id, status: "active" },
      {
        status: "acknowledged",
        acknowledgedBy: { id: user._id, name: user.name },
        acknowledgedAt: new Date(),
      },
      { new: true }
    );
  }
}

export default new CareAlertService();
