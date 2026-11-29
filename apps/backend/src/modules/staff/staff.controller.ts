import { Request, Response } from "express";
import bcrypt from "bcrypt";
import Admin from "../admins/admins.model";
import { AdminRole, CARE_ROLES, IAdmin } from "../admins/admins.types";
import Patient from "../patients/patients.model";
import Visit from "../visits/visits.model";
import sessionService from "../sessions/sessions.service";
import activityTrackingService from "../activity-tracking/activity-tracking.service";
import { ActivityTypes } from "../activity-tracking/activity-tracking.types";
import { successResponse } from "../../utils/response";
import { getAdminFromReq } from "../../utils/request-helpers";
import {
  BadRequestError,
  DuplicateError,
  ForbiddenError,
  NotFoundError,
} from "../../config/errors";
import { CareUser, isCareAdmin, isCareManager } from "../../utils/care-access";
import { trackCare } from "../../utils/care-audit";

const PROFILE_FIELDS = [
  "address",
  "emergencyContactName",
  "emergencyContactPhone",
  "licenceNumber",
  "licenceExpiry",
] as const;

// Only an Admin can create or change another Admin.
function assertCanManage(user: CareUser, target: Pick<IAdmin, "roles" | "isSuperAdmin">) {
  const targetIsAdmin =
    target.isSuperAdmin || target.roles.includes(AdminRole.CARE_ADMIN);
  if (targetIsAdmin && !isCareAdmin(user))
    throw new ForbiddenError("Only an Admin can manage Admin accounts");
}

const withRole = (roles: AdminRole[], role: AdminRole) => [
  ...roles.filter((existing) => !CARE_ROLES.includes(existing)),
  role,
];

export async function listStaff(_req: Request, res: Response) {
  const staff = await Admin.find({
    roles: { $in: CARE_ROLES },
    status: { $ne: "deleted" },
  })
    .select("-passwordHash")
    .sort({ name: 1 })
    .lean();

  const ids = staff.map((member) => member._id);
  const [sessions, patientCounts] = await Promise.all([
    sessionService.activeForAdmins(ids),
    Patient.aggregate([
      { $match: { status: "active" } },
      { $unwind: "$assignedStaff" },
      { $group: { _id: "$assignedStaff.staff", count: { $sum: 1 } } },
    ]),
  ]);

  const countByStaff = new Map(
    patientCounts.map((entry) => [String(entry._id), entry.count])
  );

  res.send(
    successResponse(
      "Staff fetched successfully",
      staff.map((member) => ({
        ...member,
        activeSessions: sessions.filter(
          (session) => String(session.admin) === String(member._id)
        ),
        assignedPatients: countByStaff.get(String(member._id)) || 0,
      }))
    )
  );
}

export async function addStaff(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const { name, email, phone, password, role } = req.body;

  assertCanManage(user, { roles: [role], isSuperAdmin: false });

  if (await Admin.exists({ email: email.toLowerCase() }))
    throw new DuplicateError("A staff member with this email already exists");

  const staff = await Admin.create({
    name,
    email,
    phone,
    passwordHash: await bcrypt.hash(password, 10),
    roles: [role],
    twoStepLogin: true,
    staff: {
      ...Object.fromEntries(PROFILE_FIELDS.map((field) => [field, req.body[field]])),
      availability: "available",
    },
  });

  await trackCare(req, {
    action: "create",
    description: `Registered staff member ${name}`,
    entity: { id: staff._id, name: "staff" },
    metadata: { role },
  });

  const { passwordHash, ...safeStaff } = staff.toObject();
  res.send(successResponse("Staff member registered", safeStaff));
}

export async function updateStaff(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const staff = await Admin.findById(req.params.id);
  if (!staff) throw new NotFoundError("Staff member not found");

  assertCanManage(user, staff);

  const { name, email, phone, password, role, status } = req.body;
  const isSelf = String(staff._id) === String(user._id);

  if (role && role !== undefined) {
    assertCanManage(user, { roles: [role], isSuperAdmin: false });
    if (isSelf && !staff.roles.includes(role))
      throw new BadRequestError("You cannot change your own role");
    staff.roles = withRole(staff.roles, role);
  }

  if (email && email.toLowerCase() !== staff.email) {
    if (await Admin.exists({ email: email.toLowerCase() }))
      throw new DuplicateError("A staff member with this email already exists");
    staff.email = email;
  }

  if (name) staff.name = name;
  if (phone) staff.phone = phone;
  if (password) staff.passwordHash = await bcrypt.hash(password, 10);

  const profile = staff.staff || { availability: "available" as const };
  for (const field of PROFILE_FIELDS) {
    if (req.body[field] !== undefined) (profile as any)[field] = req.body[field];
  }
  staff.staff = profile;

  if (status && status !== staff.status) {
    if (isSelf) throw new BadRequestError("You cannot turn off your own account");
    staff.status = status;
  }

  const changedFields = staff.modifiedPaths({ includeChildren: false });
  await staff.save();

  // A password change or a deactivation must end every signed-in device.
  if (password || status === "inactive") {
    await sessionService.endAllForAdmin(staff._id, "remote_sign_out", {
      id: user._id,
      name: user.name,
    });
  }

  await trackCare(req, {
    action: "update",
    description:
      status === "inactive"
        ? `Turned off the account of ${staff.name}`
        : `Updated the staff record of ${staff.name}`,
    entity: { id: staff._id, name: "staff" },
    metadata: {
      changedFields: changedFields.map((field) =>
        field === "passwordHash" ? "password" : field
      ),
    },
  });

  const { passwordHash, ...safeStaff } = staff.toObject();
  res.send(successResponse("Staff record updated", safeStaff));
}

export async function setAvailability(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const isSelf = req.params.id === String(user._id);
  if (!isSelf && !isCareManager(user)) throw new ForbiddenError();

  const staff = await Admin.findById(req.params.id);
  if (!staff) throw new NotFoundError("Staff member not found");

  const { availability, note, leaveUntil } = req.body;
  staff.staff = {
    ...(staff.toObject().staff || {}),
    availability,
    availabilityNote: note,
    leaveUntil: availability === "on_leave" ? leaveUntil || null : null,
  };
  await staff.save();

  const upcomingVisits =
    availability === "available"
      ? 0
      : await Visit.countDocuments({
          staff: staff._id,
          status: "scheduled",
          scheduledStart: { $gt: new Date() },
        });

  await trackCare(req, {
    action: "update",
    description: `Set ${isSelf ? "their own availability" : `${staff.name}'s availability`} to ${availability.replace(
      "_",
      " "
    )}`,
    entity: { id: staff._id, name: "staff" },
  });

  res.send(successResponse("Availability updated", { availability, upcomingVisits }));
}

export async function signOutStaff(req: Request, res: Response) {
  const user = getAdminFromReq(req);
  const staff = await Admin.findById(req.params.id).select("name roles isSuperAdmin");
  if (!staff) throw new NotFoundError("Staff member not found");

  assertCanManage(user, staff);

  const result = await sessionService.endAllForAdmin(staff._id, "remote_sign_out", {
    id: user._id,
    name: user.name,
  });

  await activityTrackingService.trackActivity({
    type: ActivityTypes.REMOTE_SIGN_OUT,
    module: "care",
    entities: [{ id: staff._id, name: "staff" }],
    performerId: user._id,
    performerName: user.name,
    description: `Signed ${staff.name} out of ${result.modifiedCount} ${
      result.modifiedCount === 1 ? "device" : "devices"
    }`,
    metadata: { action: "update" },
  });

  res.send(
    successResponse(`${staff.name} has been signed out`, {
      devices: result.modifiedCount,
    })
  );
}

// A short list for pickers, without contact or licence details.
export async function listAssignableStaff(_req: Request, res: Response) {
  const staff = await Admin.find({
    roles: { $in: [AdminRole.NURSE, AdminRole.CAREGIVER] },
    status: "active",
  })
    .select("name roles staff.availability")
    .sort({ name: 1 })
    .lean();

  res.send(successResponse("Staff fetched successfully", staff));
}
