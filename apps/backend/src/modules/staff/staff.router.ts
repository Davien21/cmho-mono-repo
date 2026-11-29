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
  addStaff,
  listAssignableStaff,
  listStaff,
  setAvailability,
  signOutStaff,
  updateStaff,
} from "./staff.controller";
import {
  addStaffSchema,
  availabilitySchema,
  updateStaffSchema,
} from "./staff.validators";

const manager = [authenticate, requireCareManager];

router.get("/care/staff", manager, listStaff);
router.get("/care/staff/assignable", manager, listAssignableStaff);
router.post("/care/staff", [...manager, validator(addStaffSchema)], addStaff);
router.put(
  "/care/staff/:id",
  [...manager, validateById(), validator(updateStaffSchema)],
  updateStaff
);
router.patch(
  "/care/staff/:id/availability",
  [authenticate, requireCareAccess, validateById(), validator(availabilitySchema)],
  setAvailability
);
router.post(
  "/care/staff/:id/sign-out",
  [...manager, validateById()],
  signOutStaff
);

export default router;
