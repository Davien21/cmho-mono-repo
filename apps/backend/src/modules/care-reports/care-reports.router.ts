import express from "express";
const router = express.Router();

import {
  authenticate,
  requireCareAccess,
  requireCareManager,
} from "../../middlewares/authentication";
import validateById from "../../middlewares/validateById";
import { getAgencyReport, getPatientProgress } from "./care-reports.controller";

router.get("/care/reports", [authenticate, requireCareManager], getAgencyReport);
router.get(
  "/care/patients/:id/progress",
  [authenticate, requireCareAccess, validateById()],
  getPatientProgress
);

export default router;
