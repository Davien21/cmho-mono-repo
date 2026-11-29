import express from "express";
const router = express.Router();

import {
  authenticate,
  requireCareAccess,
} from "../../middlewares/authentication";
import validator from "../../middlewares/validator";
import validateById from "../../middlewares/validateById";
import {
  acknowledgeHandover,
  createRecord,
  listPatientRecords,
  listRecords,
  reviewIncident,
  updateCarePlan,
} from "./care-records.controller";
import {
  reviewIncidentSchema,
  updateCarePlanSchema,
} from "./care-records.validators";

const staff = [authenticate, requireCareAccess];
const staffById = [...staff, validateById()];

router.get("/care/records", staff, listRecords);
router.get("/care/patients/:id/records", staffById, listPatientRecords);
router.post("/care/patients/:id/records", staffById, createRecord);
router.patch(
  "/care/records/:id/care-plan",
  [...staffById, validator(updateCarePlanSchema)],
  updateCarePlan
);
router.post(
  "/care/records/:id/review",
  [...staffById, validator(reviewIncidentSchema)],
  reviewIncident
);
router.post("/care/records/:id/acknowledge", staffById, acknowledgeHandover);

export default router;
