import mongoose from "mongoose";
import Medication, { IMedication, MedicationDose } from "./medications.model";
import { HOUR, agencyDayRange, agencyTimeToDate } from "../../utils/care-time";

type Id = string | mongoose.Types.ObjectId;

type SlotSource = Pick<
  IMedication,
  "times" | "startDate" | "endDate" | "stoppedAt" | "createdAt"
>;

export type SlotState =
  | "given"
  | "missed"
  | "refused"
  | "due"
  | "overdue"
  | "upcoming";

class MedicationService {
  // Doses only count from when the medication was added to the portal.
  slotsFor(medication: SlotSource, day: string) {
    const from = Math.max(
      medication.startDate.getTime(),
      medication.createdAt.getTime()
    );
    const until = Math.min(
      medication.endDate ? medication.endDate.getTime() + 24 * HOUR : Infinity,
      medication.stoppedAt ? medication.stoppedAt.getTime() : Infinity
    );

    return medication.times
      .map((time) => agencyTimeToDate(day, time))
      .filter((slot) => slot.getTime() >= from && slot.getTime() < until);
  }

  async schedule(patientId: Id, day: string) {
    const { start, end } = agencyDayRange(day);

    const [medications, doses] = await Promise.all([
      Medication.find({ patient: patientId, startDate: { $lt: end } }).lean(),
      MedicationDose.find({
        patient: patientId,
        scheduledFor: { $gte: start, $lt: end },
      }).lean(),
    ]);

    const doseBySlot = new Map(
      doses.map((dose) => [
        `${dose.medication}:${dose.scheduledFor.toISOString()}`,
        dose,
      ])
    );
    const now = Date.now();

    return medications
      .flatMap((medication) =>
        this.slotsFor(medication, day).map((slot) => {
          const dose = doseBySlot.get(`${medication._id}:${slot.toISOString()}`);
          let state: SlotState = "upcoming";
          if (dose) state = dose.status;
          else if (slot.getTime() < now - HOUR) state = "overdue";
          else if (slot.getTime() < now + HOUR) state = "due";

          return {
            medication: {
              _id: medication._id,
              name: medication.name,
              dose: medication.dose,
              route: medication.route,
              instructions: medication.instructions,
            },
            scheduledFor: slot,
            state,
            dose: dose || null,
          };
        })
      )
      .sort((a, b) => a.scheduledFor.getTime() - b.scheduledFor.getTime());
  }
}

export default new MedicationService();
