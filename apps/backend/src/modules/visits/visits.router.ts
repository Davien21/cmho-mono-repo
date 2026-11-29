import express from "express";
const router = express.Router();

import {
  authenticate,
  requireCareAccess,
  requireCareManager,
} from "../../middlewares/authentication";
import validator from "../../middlewares/validator";
import validateById from "../../middlewares/validateById";
import {
  checkIn,
  checkOut,
  listVisits,
  scheduleVisit,
  sendCheckInCode,
  updateVisit,
} from "./visits.controller";
import {
  checkInSchema,
  checkOutSchema,
  scheduleVisitSchema,
  sendCheckInCodeSchema,
  updateVisitSchema,
} from "./visits.validators";

const staff = [authenticate, requireCareAccess];
const manager = [authenticate, requireCareManager];

router.get("/care/visits", staff, listVisits);
router.post(
  "/care/visits",
  [...manager, validator(scheduleVisitSchema)],
  scheduleVisit
);
router.patch(
  "/care/visits/:id",
  [...manager, validateById(), validator(updateVisitSchema)],
  updateVisit
);
router.post(
  "/care/visits/:id/check-in/code",
  [...staff, validateById(), validator(sendCheckInCodeSchema)],
  sendCheckInCode
);
router.post(
  "/care/visits/:id/check-in",
  [...staff, validateById(), validator(checkInSchema)],
  checkIn
);
router.post(
  "/care/visits/:id/check-out",
  [...staff, validateById(), validator(checkOutSchema)],
  checkOut
);

export default router;
