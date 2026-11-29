import express from "express";
const router = express.Router();

import {
  authenticate,
  requireCareAccess,
} from "../../middlewares/authentication";
import validator from "../../middlewares/validator";
import validateById from "../../middlewares/validateById";
import {
  addMedication,
  getSchedule,
  listMedications,
  recordDose,
  stopMedication,
} from "./medications.controller";
import {
  addMedicationSchema,
  recordDoseSchema,
  stopMedicationSchema,
} from "./medications.validators";

const staff = [authenticate, requireCareAccess, validateById()];

router.get("/care/patients/:id/medications", staff, listMedications);
router.post(
  "/care/patients/:id/medications",
  [...staff, validator(addMedicationSchema)],
  addMedication
);
router.get("/care/patients/:id/medication-schedule", staff, getSchedule);
router.patch(
  "/care/medications/:id/stop",
  [...staff, validator(stopMedicationSchema)],
  stopMedication
);
router.post(
  "/care/medications/:id/doses",
  [...staff, validator(recordDoseSchema)],
  recordDose
);

export default router;
