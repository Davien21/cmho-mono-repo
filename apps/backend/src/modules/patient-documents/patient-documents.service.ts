import mongoose from "mongoose";
import multer from "multer";
import { Request } from "express";
import PatientDocument, { IPatientDocument } from "./patient-documents.model";
import { BadRequestError } from "../../config/errors";

const ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];

// Patient files stay in memory and go straight into the database, never to disk
// or a public file host.
export const patientFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req: Request, file, callback) => {
    if (ALLOWED_TYPES.includes(file.mimetype)) return callback(null, true);
    callback(new BadRequestError("Upload a photo, a PDF or a Word document"));
  },
});

const bucket = () =>
  new mongoose.mongo.GridFSBucket(mongoose.connection.db!, {
    bucketName: "patient_files",
  });

class PatientDocumentService {
  async store(
    file: Express.Multer.File,
    details: Pick<
      IPatientDocument,
      "patient" | "category" | "title" | "note" | "uploadedBy"
    >
  ) {
    const upload = bucket().openUploadStream(file.originalname, {
      metadata: { patient: details.patient, contentType: file.mimetype },
    });

    await new Promise<void>((resolve, reject) => {
      upload.once("finish", () => resolve());
      upload.once("error", reject);
      upload.end(file.buffer);
    });

    return PatientDocument.create({
      ...details,
      fileId: upload.id,
      filename: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
    });
  }

  openFile(fileId: mongoose.Types.ObjectId) {
    return bucket().openDownloadStream(fileId);
  }
}

export default new PatientDocumentService();
