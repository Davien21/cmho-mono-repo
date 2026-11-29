import mongoose from "mongoose";
import Patient, { nextPatientNumber } from "./patients.model";
import { IPatient } from "./patients.types";
import Admin from "../admins/admins.model";
import { CARE_ROLES } from "../admins/admins.types";
import { BadRequestError, NotFoundError } from "../../config/errors";
import { CareUser, isCareManager } from "../../utils/care-access";

type Id = string | mongoose.Types.ObjectId;

const STAFF_FIELDS = "name roles phone status staff.availability";

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

class PatientService {
  // Managers see every patient; nurses and caregivers only those assigned to them.
  scopeFor(user: CareUser): Record<string, any> {
    return isCareManager(user) ? {} : { "assignedStaff.staff": user._id };
  }

  async list(
    user: CareUser,
    options: { status?: string; search?: string; page: number; limit: number }
  ) {
    const { status, search, page, limit } = options;
    const filter = this.scopeFor(user);

    if (status) filter.status = status;
    if (search) {
      const pattern = { $regex: escapeRegex(search), $options: "i" };
      filter.$or = [
        { firstName: pattern },
        { lastName: pattern },
        { patientNumber: pattern },
        { phone: pattern },
      ];
    }

    const [data, total] = await Promise.all([
      Patient.find(filter)
        .sort({ status: 1, lastName: 1, firstName: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("assignedStaff.staff", STAFF_FIELDS)
        .lean(),
      Patient.countDocuments(filter),
    ]);

    return { data, total, page, limit };
  }

  async getAccessible(user: CareUser, id: Id) {
    const patient = await Patient.findOne({
      _id: id,
      ...this.scopeFor(user),
    }).populate("assignedStaff.staff", STAFF_FIELDS);

    if (!patient) throw new NotFoundError("Patient not found");

    return patient;
  }

  async assertAccess(user: CareUser, id: Id) {
    const patient = await Patient.findOne({ _id: id, ...this.scopeFor(user) })
      .select("firstName lastName status allergies phone emergencyContact")
      .lean();

    if (!patient) throw new NotFoundError("Patient not found");

    return patient;
  }

  async accessibleIds(user: CareUser) {
    if (isCareManager(user)) return null;

    const patients = await Patient.find(this.scopeFor(user)).select("_id").lean();
    return patients.map((patient) => patient._id);
  }

  async create(data: Partial<IPatient>) {
    return Patient.create({ ...data, patientNumber: await nextPatientNumber() });
  }

  async setAssignments(patientId: Id, staffIds: string[], assignedBy: CareUser) {
    const patient = await Patient.findById(patientId);
    if (!patient) throw new NotFoundError("Patient not found");

    const current = new Map(
      patient.assignedStaff.map((entry) => [String(entry.staff), entry])
    );
    const added = staffIds.filter((id) => !current.has(id));

    if (added.length) await this.assertAssignable(added);

    patient.assignedStaff = staffIds.map(
      (id) =>
        current.get(id) || {
          staff: new mongoose.Types.ObjectId(id),
          assignedAt: new Date(),
          assignedBy: { id: assignedBy._id, name: assignedBy.name },
        }
    );

    await patient.save();
    return patient.populate("assignedStaff.staff", STAFF_FIELDS);
  }

  async assertAssignable(staffIds: Id[]) {
    const staff = await Admin.find({ _id: { $in: staffIds } })
      .select("name roles status staff")
      .lean();

    if (staff.length !== new Set(staffIds.map(String)).size)
      throw new BadRequestError("One of the selected staff was not found");

    for (const member of staff) {
      const isCareStaff = member.roles.some((role) => CARE_ROLES.includes(role));
      if (member.status !== "active" || !isCareStaff)
        throw new BadRequestError(`${member.name} cannot be assigned to patients`);

      const availability = member.staff?.availability || "available";
      if (availability === "on_leave")
        throw new BadRequestError(`${member.name} is on leave and cannot be assigned`);
      if (availability === "unavailable")
        throw new BadRequestError(`${member.name} is unavailable and cannot be assigned`);
    }
  }
}

export default new PatientService();
