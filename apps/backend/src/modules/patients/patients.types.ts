import mongoose from "mongoose";

type ObjectId = mongoose.Types.ObjectId;

export type PatientStatus = "active" | "discharged";

export interface IActor {
  id: ObjectId;
  name: string;
}

export interface IPatient {
  _id: ObjectId;
  patientNumber: string;
  firstName: string;
  lastName: string;
  dateOfBirth: Date;
  // True when staff recorded an age and the birth date was worked out from it.
  dobEstimated: boolean;
  gender: "female" | "male" | "other";
  address: string;
  phone: string;
  emergencyContact: { name: string; relationship: string; phone: string };
  reasonForCare: string;
  hospitalDischarge?: {
    hospital?: string;
    dischargeDate?: Date | null;
    diagnosis?: string;
    notes?: string;
  };
  allergies: string[];
  conditions: string[];
  healthNotes?: string;
  status: PatientStatus;
  admittedAt: Date;
  discharge?: {
    at: Date;
    by: IActor;
    reason: string;
    summary?: string;
  } | null;
  assignedStaff: Array<{
    staff: ObjectId;
    assignedAt: Date;
    assignedBy: IActor;
  }>;
  createdBy: IActor;
  createdAt: Date;
  updatedAt: Date;
}
