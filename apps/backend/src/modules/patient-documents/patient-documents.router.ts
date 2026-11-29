import express from "express";
const router = express.Router();

import {
  authenticate,
  requireCareAccess,
} from "../../middlewares/authentication";
import validateById from "../../middlewares/validateById";
import {
  downloadDocument,
  listConsents,
  listDocuments,
  recordConsent,
  uploadDocument,
} from "./patient-documents.controller";
import { patientFileUpload } from "./patient-documents.service";

const staff = [authenticate, requireCareAccess, validateById()];

router.get("/care/patients/:id/documents", staff, listDocuments);
router.post(
  "/care/patients/:id/documents",
  [...staff, patientFileUpload.single("file")],
  uploadDocument
);
router.get("/care/documents/:id/file", staff, downloadDocument);
router.get("/care/patients/:id/consents", staff, listConsents);
router.post(
  "/care/patients/:id/consents",
  [...staff, patientFileUpload.single("file")],
  recordConsent
);

export default router;
