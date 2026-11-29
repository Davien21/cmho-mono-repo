import express from "express";
const router = express.Router();

import {
  authenticate,
  requireCareAccess,
  requireCareManager,
} from "../../middlewares/authentication";
import {
  getCareActivity,
  getDashboard,
  getMyDay,
  listPatientNames,
} from "./care-dashboard.controller";

router.get("/care/dashboard", [authenticate, requireCareManager], getDashboard);
router.get("/care/activity", [authenticate, requireCareManager], getCareActivity);
router.get("/care/my-day", [authenticate, requireCareAccess], getMyDay);
router.get(
  "/care/patient-names",
  [authenticate, requireCareAccess],
  listPatientNames
);

export default router;
