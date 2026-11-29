import { Request } from "express";
import activityTrackingService from "../modules/activity-tracking/activity-tracking.service";
import { ActivityTypes } from "../modules/activity-tracking/activity-tracking.types";
import { getAdminFromReq } from "./request-helpers";
import { careRoleLabel } from "./care-access";

type Id = string | { toString(): string };

interface CareAuditEntry {
  action: "view" | "create" | "update";
  description: string;
  patient?: { _id: Id; firstName: string; lastName: string } | null;
  entity?: { id: Id; name: string };
  metadata?: Record<string, any>;
}

const ACTION_TYPES = {
  view: ActivityTypes.CARE_VIEW,
  create: ActivityTypes.CARE_CREATE,
  update: ActivityTypes.CARE_UPDATE,
};

// A chart refetches the same section many times while it is open; one view
// entry per person, per section, per window keeps the log readable.
const VIEW_WINDOW_MS = 10 * 60 * 1000;
const recentViews = new Map<string, number>();

export async function trackCare(req: Request, entry: CareAuditEntry) {
  const user = getAdminFromReq(req);
  const { action, description, patient, entity, metadata } = entry;

  if (action === "view") {
    const key = `${user._id}:${description}:${patient?._id ?? ""}`;
    const last = recentViews.get(key);
    if (last && Date.now() - last < VIEW_WINDOW_MS) return;
    recentViews.set(key, Date.now());
    if (recentViews.size > 5000) recentViews.clear();
  }

  const entities = [];
  if (patient) entities.push({ id: String(patient._id), name: "patient" });
  if (entity) entities.push({ id: String(entity.id), name: entity.name });

  await activityTrackingService.trackActivity({
    type: ACTION_TYPES[action],
    module: "care",
    entities,
    performerId: user._id,
    performerName: user.name,
    description,
    metadata: {
      ...metadata,
      action,
      performerRole: careRoleLabel(user),
      ...(patient && {
        patientId: String(patient._id),
        patientName: `${patient.firstName} ${patient.lastName}`,
      }),
    },
  });
}
