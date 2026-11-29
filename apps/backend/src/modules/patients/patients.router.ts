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
  listPatients,
  registerPatient,
  getPatient,
  updatePatient,
  dischargePatient,
  readmitPatient,
  setAssignments,
} from "./patients.controller";
import {
  assignmentsSchema,
  dischargePatientSchema,
  listPatientsSchema,
  registerPatientSchema,
  updatePatientSchema,
} from "./patients.validators";

const staff = [authenticate, requireCareAccess];
const manager = [authenticate, requireCareManager];

router.get(
  "/care/patients",
  [...staff, validator(listPatientsSchema, "query")],
  listPatients
);
router.post(
  "/care/patients",
  [...manager, validator(registerPatientSchema)],
  registerPatient
);
router.get("/care/patients/:id", [...staff, validateById()], getPatient);
router.put(
  "/care/patients/:id",
  [...manager, validateById(), validator(updatePatientSchema)],
  updatePatient
);
router.post(
  "/care/patients/:id/discharge",
  [...manager, validateById(), validator(dischargePatientSchema)],
  dischargePatient
);
router.post(
  "/care/patients/:id/readmit",
  [...manager, validateById()],
  readmitPatient
);
router.put(
  "/care/patients/:id/assignments",
  [...manager, validateById(), validator(assignmentsSchema)],
  setAssignments
);

export default router;
