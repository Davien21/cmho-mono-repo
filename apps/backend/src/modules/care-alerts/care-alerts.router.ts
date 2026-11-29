import express from "express";
const router = express.Router();

import {
  authenticate,
  requireCareManager,
} from "../../middlewares/authentication";
import validateById from "../../middlewares/validateById";
import { acknowledgeAlert, listAlerts } from "./care-alerts.controller";

const manager = [authenticate, requireCareManager];

router.get("/care/alerts", manager, listAlerts);
router.patch(
  "/care/alerts/:id/acknowledge",
  [...manager, validateById()],
  acknowledgeAlert
);

export default router;
