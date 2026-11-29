import { Request, Response } from "express";
import PatientDocument, {
  Consent,
  DOCUMENT_CATEGORIES,
} from "./patient-documents.model";
import patientDocumentService from "./patient-documents.service";
import patientService from "../patients/patients.service";
import { successResponse } from "../../utils/response";
import { getAdminFromReq } from "../../utils/request-helpers";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from "../../config/errors";
import { isClinician } from "../../utils/care-access";
import { trackCare } from "../../utils/care-audit";

const fullName = (patient: { firstName: string; lastName: string }) =>
  `${patient.firstName} ${patient.lastName}`;

async function clinicianAndPatient(req: Request, patientId = req.params.id) {
  const user = getAdminFromReq(req);
  if (!isClinician(user)) throw new ForbiddenError();

  const patient = await patientService.assertAccess(user, patientId);
  return { user, patient };
}

export async function listDocuments(req: Request, res: Response) {
  const { patient } = await clinicianAndPatient(req);

  const documents = await PatientDocument.find({ patient: patient._id })
    .sort({ createdAt: -1 })
    .lean();

  await trackCare(req, {
    action: "view",
    description: `Viewed the documents of ${fullName(patient)}`,
    patient,
  });

  res.send(successResponse("Documents fetched successfully", documents));
}

export async function uploadDocument(req: Request, res: Response) {
  const { user, patient } = await clinicianAndPatient(req);
  const { category, title, note } = req.body;

  if (!req.file) throw new BadRequestError("Choose a file to upload");
  if (!DOCUMENT_CATEGORIES.includes(category))
    throw new BadRequestError("Choose what kind of document this is");

  const document = await patientDocumentService.store(req.file, {
    patient: patient._id,
    category,
    title: title?.trim() || req.file.originalname,
    note,
    uploadedBy: { id: user._id, name: user.name },
  });

  await trackCare(req, {
    action: "create",
    description: `Uploaded "${document.title}" to the record of ${fullName(patient)}`,
    patient,
    entity: { id: document._id, name: "document" },
  });

  res.send(successResponse("Document uploaded", document));
}

export async function downloadDocument(req: Request, res: Response) {
  const document = await PatientDocument.findById(req.params.id);
  if (!document) throw new NotFoundError("Document not found");

  const { patient } = await clinicianAndPatient(req, String(document.patient));

  await trackCare(req, {
    action: "view",
    description: `Opened "${document.title}" from the record of ${fullName(patient)}`,
    patient,
    entity: { id: document._id, name: "document" },
  });

  res.setHeader("Content-Type", document.mimeType);
  res.setHeader("Content-Length", String(document.size));
  res.setHeader(
    "Content-Disposition",
    `inline; filename="${encodeURIComponent(document.filename)}"`
  );
  res.setHeader("Cache-Control", "private, no-store");

  patientDocumentService
    .openFile(document.fileId)
    .on("error", () => res.destroy())
    .pipe(res);
}

export async function listConsents(req: Request, res: Response) {
  const { patient } = await clinicianAndPatient(req);

  const consents = await Consent.find({ patient: patient._id })
    .sort({ signedAt: -1 })
    .populate("document", "title filename mimeType")
    .lean();

  res.send(successResponse("Consent forms fetched successfully", consents));
}

export async function recordConsent(req: Request, res: Response) {
  const { user, patient } = await clinicianAndPatient(req);
  const { title, statement, signerName, signerRelationship, signature, signedAt } =
    req.body;

  if (!title?.trim()) throw new BadRequestError("Give the consent form a title");
  if (!signerName?.trim() || !signerRelationship?.trim())
    throw new BadRequestError("Say who signed the form");

  const recordedBy = { id: user._id, name: user.name };
  let consent;

  if (req.file) {
    const document = await patientDocumentService.store(req.file, {
      patient: patient._id,
      category: "consent_form",
      title,
      uploadedBy: recordedBy,
    });

    consent = await Consent.create({
      patient: patient._id,
      title,
      method: "paper",
      signerName,
      signerRelationship,
      document: document._id,
      signedAt: signedAt ? new Date(signedAt) : new Date(),
      recordedBy,
    });
  } else {
    if (!/^data:image\/png;base64,/.test(signature || ""))
      throw new BadRequestError("A signature is required");
    if (signature.length > 400_000)
      throw new BadRequestError("The signature image is too large");
    if (!statement?.trim())
      throw new BadRequestError("Add the statement the patient is agreeing to");

    consent = await Consent.create({
      patient: patient._id,
      title,
      method: "electronic",
      statement,
      signerName,
      signerRelationship,
      signature,
      signedAt: new Date(),
      recordedBy,
    });
  }

  await trackCare(req, {
    action: "create",
    description: `Recorded the consent form "${title}" for ${fullName(
      patient
    )}, signed by ${signerName}`,
    patient,
    entity: { id: consent._id, name: "consent" },
    metadata: { method: consent.method },
  });

  res.send(successResponse("Consent recorded", consent));
}
