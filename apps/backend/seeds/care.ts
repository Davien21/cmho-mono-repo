/**
 * Demo data for the home care portal. Run with `pnpm seed:care`.
 *
 * It replaces the home care collections and the demo staff accounts below, and
 * leaves salary and inventory data alone. It refuses to run in production.
 *
 * Demo sign-ins (all use DEMO_PASSWORD):
 *   admin@wilovehomecare.test      Admin
 *   manager@wilovehomecare.test    Clinical Manager
 *   amaka@wilovehomecare.test      Nurse
 *   ibrahim@wilovehomecare.test    Nurse (licence expiring soon)
 *   blessing@wilovehomecare.test   Caregiver (PSW)
 *   tunde@wilovehomecare.test      Caregiver (PSW)
 */
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import zlib from "zlib";

import { env } from "../src/config/env";
import logger from "../src/config/logger";
import Admin from "../src/modules/admins/admins.model";
import { AdminRole } from "../src/modules/admins/admins.types";
import Session from "../src/modules/sessions/sessions.model";
import Patient, { nextPatientNumber } from "../src/modules/patients/patients.model";
import CareRecord from "../src/modules/care-records/care-records.model";
import Medication, {
  MedicationDose,
} from "../src/modules/medications/medications.model";
import Visit from "../src/modules/visits/visits.model";
import CareAlert from "../src/modules/care-alerts/care-alerts.model";
import careAlertService from "../src/modules/care-alerts/care-alerts.service";
import PatientDocument, {
  Consent,
} from "../src/modules/patient-documents/patient-documents.model";
import ActivityRecord from "../src/modules/activity-tracking/activity-tracking.model";
import { DAY, HOUR, agencyDay, agencyTimeToDate } from "../src/utils/care-time";

const DEMO_PASSWORD = "CareDemo#2026";
const DEMO_DOMAIN = "@wilovehomecare.test";
const MINUTE = 60 * 1000;

const now = Date.now();
const ago = (ms: number) => new Date(now - ms);
const ahead = (ms: number) => new Date(now + ms);
const dayAt = (daysAgo: number, time: string) =>
  agencyTimeToDate(agencyDay(ago(daysAgo * DAY)), time);

function crc32(buffer: Buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

// Draws a handwriting-like line so signed forms and visits look real.
function signatureImage(seed: number) {
  const width = 260;
  const height = 70;
  const raw = Buffer.alloc((width + 1) * height, 255);

  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    for (let x = 16; x < width - 16; x++) {
      const line =
        35 + 13 * Math.sin(x / (7 + seed)) + 7 * Math.sin(x / 2.9 + seed);
      if (Math.abs(y - line) < 1.4) raw[y * (width + 1) + 1 + x] = 25;
    }
  }

  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;

  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);

  return `data:image/png;base64,${png.toString("base64")}`;
}

async function clearCareData() {
  const demoStaff = await Admin.find({ email: { $regex: `${DEMO_DOMAIN}$` } })
    .select("_id")
    .lean();
  const demoStaffIds = demoStaff.map((member) => member._id);

  await Promise.all([
    Patient.deleteMany({}),
    CareRecord.deleteMany({}),
    Medication.deleteMany({}),
    MedicationDose.deleteMany({}),
    Visit.deleteMany({}),
    CareAlert.deleteMany({}),
    PatientDocument.deleteMany({}),
    Consent.deleteMany({}),
    ActivityRecord.deleteMany({ module: "care" }),
    Session.deleteMany({ admin: { $in: demoStaffIds } }),
    Admin.deleteMany({ _id: { $in: demoStaffIds } }),
    mongoose.connection.collection("counters").deleteOne({ _id: "patient" as any }),
    mongoose.connection.collection("patient_files.files").deleteMany({}),
    mongoose.connection.collection("patient_files.chunks").deleteMany({}),
  ]);
}

async function seedStaff() {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const member = (
    name: string,
    email: string,
    phone: string,
    role: AdminRole,
    staff: Record<string, unknown> = {}
  ) => ({
    name,
    email: `${email}${DEMO_DOMAIN}`,
    phone,
    passwordHash,
    roles: [role],
    twoStepLogin: true,
    staff: { availability: "available", ...staff },
  });

  const [admin, manager, amaka, ibrahim, grace, blessing, tunde, chiamaka] =
    await Admin.create([
      member("Ngozi Adeyemi", "admin", "08030000001", AdminRole.CARE_ADMIN),
      member("Funke Balogun", "manager", "08030000002", AdminRole.CLINICAL_MANAGER, {
        licenceNumber: "RN-204517",
        licenceExpiry: ahead(400 * DAY),
      }),
      member("Amaka Eze", "amaka", "08030000003", AdminRole.NURSE, {
        licenceNumber: "RN-318842",
        licenceExpiry: ahead(290 * DAY),
        address: "14 Admiralty Way, Lekki",
      }),
      member("Ibrahim Musa", "ibrahim", "08030000004", AdminRole.NURSE, {
        licenceNumber: "RN-277103",
        licenceExpiry: ahead(12 * DAY),
        address: "6 Opebi Road, Ikeja",
      }),
      member("Grace Effiong", "grace", "08030000005", AdminRole.NURSE, {
        licenceNumber: "RN-301976",
        licenceExpiry: ahead(180 * DAY),
        availability: "on_leave",
        availabilityNote: "Annual leave",
        leaveUntil: ahead(9 * DAY),
      }),
      member("Blessing Okafor", "blessing", "08030000006", AdminRole.CAREGIVER),
      member("Tunde Bakare", "tunde", "08030000007", AdminRole.CAREGIVER),
      member("Chiamaka Obi", "chiamaka", "08030000008", AdminRole.CAREGIVER, {
        availability: "unavailable",
        availabilityNote: "Off sick",
      }),
    ]);

  return { admin, manager, amaka, ibrahim, grace, blessing, tunde, chiamaka };
}

type Staff = Awaited<ReturnType<typeof seedStaff>>;
type Member = Staff[keyof Staff];

const actor = (member: Member) => ({ id: member._id, name: member.name });
const author = (member: Member) => ({
  ...actor(member),
  role: member.roles.includes(AdminRole.NURSE) ? "Nurse" : "Caregiver",
});

async function seedPatients(staff: Staff) {
  const { manager, amaka, ibrahim, blessing, tunde } = staff;
  const assign = (...members: Member[]) =>
    members.map((member) => ({
      staff: member._id,
      assignedAt: ago(12 * DAY),
      assignedBy: actor(manager),
    }));

  const patients = [
    {
      firstName: "Adaeze",
      lastName: "Nwosu",
      dateOfBirth: new Date("1948-03-14"),
      gender: "female",
      address: "22 Bourdillon Road, Ikoyi, Lagos",
      phone: "08051110001",
      emergencyContact: { name: "Chidi Nwosu", relationship: "Son", phone: "08051110002" },
      reasonForCare: "Recovery after a stroke. Needs help with mobility, personal care and medication.",
      hospitalDischarge: {
        hospital: "Lagos University Teaching Hospital",
        dischargeDate: ago(14 * DAY),
        diagnosis: "Ischaemic stroke with left-sided weakness",
        notes: "Physiotherapy three times a week. Review blood pressure daily.",
      },
      allergies: ["Penicillin"],
      conditions: ["Hypertension", "Type 2 diabetes"],
      healthNotes: "Soft diet. Uses a walking frame.",
      admittedAt: ago(13 * DAY),
      assignedStaff: assign(amaka, blessing),
    },
    {
      firstName: "Emeka",
      lastName: "Okonkwo",
      dateOfBirth: new Date("1955-11-02"),
      gender: "male",
      address: "5 Adeola Odeku Street, Victoria Island, Lagos",
      phone: "08051110003",
      emergencyContact: { name: "Ifeoma Okonkwo", relationship: "Wife", phone: "08051110004" },
      reasonForCare: "Wound care after a hip replacement.",
      hospitalDischarge: {
        hospital: "Reddington Hospital",
        dischargeDate: ago(9 * DAY),
        diagnosis: "Right total hip replacement",
        notes: "Dress the wound every two days. Watch for signs of infection.",
      },
      allergies: ["Ibuprofen"],
      conditions: ["Osteoarthritis"],
      admittedAt: ago(8 * DAY),
      assignedStaff: assign(amaka, tunde),
    },
    {
      firstName: "Hauwa",
      lastName: "Abdullahi",
      dateOfBirth: new Date(Date.UTC(new Date().getFullYear() - 81, 0, 1)),
      dobEstimated: true,
      gender: "female",
      address: "18 Allen Avenue, Ikeja, Lagos",
      phone: "08051110005",
      emergencyContact: { name: "Aisha Abdullahi", relationship: "Daughter", phone: "08051110006" },
      reasonForCare: "Dementia. Needs daily personal care, feeding support and companionship.",
      allergies: [],
      conditions: ["Dementia", "Arthritis"],
      healthNotes: "Becomes anxious in the evening. Likes the radio on.",
      admittedAt: ago(30 * DAY),
      assignedStaff: assign(ibrahim, blessing),
    },
    {
      firstName: "Samuel",
      lastName: "Adebayo",
      dateOfBirth: new Date("1962-07-21"),
      gender: "male",
      address: "9 Isaac John Street, GRA Ikeja, Lagos",
      phone: "08051110007",
      emergencyContact: { name: "Bola Adebayo", relationship: "Sister", phone: "08051110008" },
      reasonForCare: "Diabetes management and care of a foot ulcer.",
      allergies: ["Sulfa drugs"],
      conditions: ["Type 2 diabetes", "Peripheral neuropathy"],
      admittedAt: ago(20 * DAY),
      assignedStaff: assign(ibrahim, tunde),
    },
    {
      firstName: "Margaret",
      lastName: "Ekpo",
      dateOfBirth: new Date("1940-09-09"),
      gender: "female",
      address: "31 Glover Road, Ikoyi, Lagos",
      phone: "08051110009",
      emergencyContact: { name: "Daniel Ekpo", relationship: "Grandson", phone: "08051110010" },
      reasonForCare: "Palliative support and comfort care at home.",
      allergies: ["Latex"],
      conditions: ["Heart failure"],
      admittedAt: ago(6 * DAY),
      assignedStaff: assign(amaka, blessing),
    },
    {
      firstName: "Joseph",
      lastName: "Uche",
      dateOfBirth: new Date("1970-01-30"),
      gender: "male",
      address: "3 Bishop Oluwole Street, Victoria Island, Lagos",
      phone: "08051110011",
      emergencyContact: { name: "Ruth Uche", relationship: "Wife", phone: "08051110012" },
      reasonForCare: "Short-term nursing after abdominal surgery.",
      allergies: [],
      conditions: [],
      admittedAt: ago(45 * DAY),
      status: "discharged",
      discharge: {
        at: ago(10 * DAY),
        by: actor(manager),
        reason: "Recovered. Care goals met.",
        summary: "Wound fully healed. Walking independently. No further visits needed.",
      },
      assignedStaff: assign(ibrahim),
    },
  ];

  const created = [];
  for (const patient of patients) {
    created.push(
      await Patient.create({
        ...patient,
        patientNumber: await nextPatientNumber(),
        createdBy: actor(manager),
      })
    );
  }

  const [adaeze, emeka, hauwa, samuel, margaret, joseph] = created;
  return { adaeze, emeka, hauwa, samuel, margaret, joseph };
}

type Patients = Awaited<ReturnType<typeof seedPatients>>;

const CHECKLIST_TASKS = [
  "Bathing and hygiene",
  "Oral care",
  "Feeding",
  "Mobility",
  "Toileting",
  "Repositioning",
  "Comfort and companionship",
];

async function seedRecords(staff: Staff, patients: Patients) {
  const { amaka, ibrahim, blessing, tunde } = staff;
  const { adaeze, emeka, hauwa, samuel, margaret } = patients;

  const record = (
    kind: string,
    patient: { _id: mongoose.Types.ObjectId },
    by: Member,
    occurredAt: Date,
    fields: Record<string, unknown>,
    enteredAt = new Date(occurredAt.getTime() + 15 * MINUTE)
  ) => ({
    kind,
    patient: patient._id,
    author: author(by),
    occurredAt,
    createdAt: enteredAt,
    isLateEntry: enteredAt.getTime() - occurredAt.getTime() > 2 * HOUR,
    ...fields,
  });

  const records: Record<string, unknown>[] = [
    record("assessment", adaeze, amaka, dayAt(13, "10:00"), {
      assessmentType: "initial",
      generalCondition: "Alert and cooperative. Left-sided weakness. Needs two-person help to stand.",
      vitals: { temperature: 36.7, pulse: 82, respiratoryRate: 18, systolic: 158, diastolic: 96, oxygenSaturation: 96, bloodGlucose: 9.2 },
      painScore: 3,
      mobility: "needs_assistance",
      mentalState: "alert",
      skinCondition: "Intact. Redness over the sacrum.",
      nutrition: "Eating half portions. Soft diet.",
      fallRisk: "high",
      pressureSoreRisk: "medium",
      summary: "Start daily nursing visits and twice-daily caregiver support.",
      nextReviewDate: dayAt(6, "10:00"),
    }),
    record("assessment", adaeze, amaka, dayAt(6, "10:00"), {
      assessmentType: "review",
      generalCondition: "Stronger. Stands with one person and a walking frame.",
      vitals: { temperature: 36.6, pulse: 78, respiratoryRate: 17, systolic: 142, diastolic: 88, oxygenSaturation: 97, bloodGlucose: 7.8 },
      painScore: 2,
      mobility: "needs_assistance",
      mentalState: "alert",
      skinCondition: "Sacral redness resolved.",
      nutrition: "Eating full soft meals.",
      fallRisk: "medium",
      pressureSoreRisk: "low",
      summary: "Good progress. Continue the plan. Review in one week.",
      nextReviewDate: dayAt(-1, "10:00"),
    }),
    record("care_plan", adaeze, amaka, dayAt(13, "11:00"), {
      goals: [
        { description: "Walk 10 metres with a frame and one helper", targetDate: ahead(14 * DAY), status: "in_progress" },
        { description: "Blood pressure below 140/90", targetDate: ahead(21 * DAY), status: "in_progress" },
        { description: "No pressure sores", status: "achieved" },
      ],
      interventions: [
        { task: "Check blood pressure and blood glucose", frequency: "Every day", assignedTo: "nurse" },
        { task: "Give medications and record them", frequency: "Morning and evening", assignedTo: "nurse" },
        { task: "Help with bathing, dressing and oral care", frequency: "Every morning", assignedTo: "caregiver" },
        { task: "Walking practice with the frame", frequency: "Twice a day", assignedTo: "caregiver" },
        { task: "Reposition in bed", frequency: "Every 2 hours when in bed", assignedTo: "caregiver" },
      ],
      notes: "Family prefers visits after 8am.",
      reviewDate: dayAt(-1, "10:00"),
      planStatus: "active",
    }),
    record("assessment", emeka, amaka, dayAt(8, "09:30"), {
      assessmentType: "initial",
      generalCondition: "Comfortable at rest. Walking with crutches.",
      vitals: { temperature: 36.9, pulse: 76, respiratoryRate: 16, systolic: 128, diastolic: 80, oxygenSaturation: 98 },
      painScore: 5,
      mobility: "needs_assistance",
      mentalState: "alert",
      skinCondition: "Surgical wound on the right hip, clean and dry.",
      fallRisk: "medium",
      pressureSoreRisk: "low",
      summary: "Wound dressing every two days. Pain relief before physiotherapy.",
    }),
    record("care_plan", emeka, amaka, dayAt(8, "10:15"), {
      goals: [
        { description: "Wound healed with no infection", targetDate: ahead(20 * DAY), status: "in_progress" },
        { description: "Walk indoors without crutches", targetDate: ahead(30 * DAY), status: "in_progress" },
      ],
      interventions: [
        { task: "Change the wound dressing", frequency: "Every 2 days", assignedTo: "nurse" },
        { task: "Help with washing and dressing", frequency: "Every morning", assignedTo: "caregiver" },
        { task: "Supervised walking", frequency: "Three times a day", assignedTo: "caregiver" },
      ],
      planStatus: "active",
    }),
    record("care_plan", hauwa, ibrahim, dayAt(29, "12:00"), {
      goals: [
        { description: "Keep weight stable", status: "in_progress" },
        { description: "No falls at home", status: "in_progress" },
      ],
      interventions: [
        { task: "Full personal care", frequency: "Every morning", assignedTo: "caregiver" },
        { task: "Help with meals and drinks", frequency: "Every meal", assignedTo: "caregiver" },
        { task: "Nursing review", frequency: "Once a week", assignedTo: "nurse" },
      ],
      planStatus: "active",
    }),
    record("care_plan", samuel, ibrahim, dayAt(19, "14:00"), {
      goals: [
        { description: "Foot ulcer reduced to under 1 cm", targetDate: ahead(25 * DAY), status: "in_progress" },
        { description: "Fasting blood glucose between 4 and 7 mmol/L", status: "in_progress" },
      ],
      interventions: [
        { task: "Dress the foot ulcer", frequency: "Every day", assignedTo: "nurse" },
        { task: "Check blood glucose", frequency: "Before breakfast", assignedTo: "nurse" },
        { task: "Help with foot hygiene", frequency: "Every day", assignedTo: "caregiver" },
      ],
      planStatus: "active",
    }),
    record("care_plan", margaret, amaka, dayAt(6, "15:00"), {
      goals: [{ description: "Comfortable and pain free", status: "in_progress" }],
      interventions: [
        { task: "Pain and comfort review", frequency: "Every day", assignedTo: "nurse" },
        { task: "Mouth care and repositioning", frequency: "Every 3 hours", assignedTo: "caregiver" },
      ],
      planStatus: "active",
    }),
  ];

  const pressures = [
    [152, 94],
    [150, 92],
    [148, 90],
    [146, 90],
    [144, 88],
    [142, 86],
  ];
  pressures.forEach(([systolic, diastolic], index) => {
    const daysAgo = pressures.length - index;
    records.push(
      record("nursing_note", adaeze, amaka, dayAt(daysAgo, "09:00"), {
        careGiven: "Morning medications given. Blood pressure and glucose checked. Walking practice supervised.",
        vitals: { temperature: 36.6, pulse: 80 - index, respiratoryRate: 18, systolic, diastolic, oxygenSaturation: 97, bloodGlucose: 8.6 - index * 0.2 },
        medicationsGiven: "Amlodipine 5 mg, Metformin 500 mg",
        conditionChange: index % 3 === 0 ? "improved" : "no_change",
        conditionNotes: index % 3 === 0 ? "Stood for longer today." : undefined,
      }),
      record("checklist", adaeze, blessing, dayAt(daysAgo, "08:15"), {
        tasks: CHECKLIST_TASKS.map((label) => ({
          label,
          status: label === "Repositioning" && index === 2 ? "not_needed" : "done",
        })),
        observations: "Ate well. In good spirits.",
      })
    );
  });

  records.push(
    record("nursing_note", emeka, amaka, dayAt(2, "11:00"), {
      careGiven: "Wound dressing changed. Wound clean, edges closing well.",
      vitals: { temperature: 37.0, pulse: 78, systolic: 126, diastolic: 78, oxygenSaturation: 98 },
      conditionChange: "improved",
    }),
    record("checklist", emeka, tunde, dayAt(1, "08:30"), {
      tasks: CHECKLIST_TASKS.map((label) => ({
        label,
        status: label === "Bathing and hygiene" ? "refused" : "done",
        note: label === "Bathing and hygiene" ? "Asked to wash later with his wife's help." : undefined,
      })),
    }),
    record("checklist", hauwa, blessing, dayAt(1, "10:00"), {
      tasks: CHECKLIST_TASKS.map((label) => ({ label, status: "done" })),
      observations: "Calm this morning. Finished breakfast.",
    }),
    // Recorded on paper during a network outage and entered the next day.
    record(
      "nursing_note",
      samuel,
      ibrahim,
      dayAt(1, "16:00"),
      {
        careGiven: "Foot ulcer cleaned and dressed. Ulcer measures 1.8 cm.",
        vitals: { temperature: 36.8, pulse: 84, systolic: 134, diastolic: 84, bloodGlucose: 10.4 },
        conditionChange: "no_change",
        lateReason: "No network at the patient's home. Written on paper during the visit.",
      },
      ago(3 * HOUR)
    ),
    record("nursing_note", margaret, amaka, ago(95 * MINUTE), {
      careGiven: "Comfort review. Breathless on moving. Sat upright, family told to call if it worsens.",
      vitals: { temperature: 38.6, pulse: 118, respiratoryRate: 26, systolic: 98, diastolic: 60, oxygenSaturation: 90 },
      conditionChange: "deteriorated",
      conditionNotes: "More breathless than yesterday. Doctor informed by phone.",
    }),
    record("handover", adaeze, blessing, ago(4 * HOUR), {
      shift: "morning",
      updates: "Good morning. Washed and dressed, walked to the sitting room with the frame.",
      completedTasks: ["Bath and oral care", "Breakfast", "Morning walking practice"],
      pendingTasks: ["Afternoon walking practice", "Reposition at 2pm"],
      importantNotes: "Her son visits at 4pm and wants an update on the walking.",
    }),
    record("handover", hauwa, blessing, dayAt(1, "13:00"), {
      shift: "morning",
      updates: "Settled morning. Ate all her breakfast.",
      completedTasks: ["Personal care", "Breakfast"],
      pendingTasks: ["Lunch", "Afternoon drinks"],
      acknowledgedBy: actor(ibrahim),
      acknowledgedAt: dayAt(1, "13:20"),
    }),
    record("incident", hauwa, blessing, ago(26 * HOUR), {
      incidentType: "fall",
      severity: "moderate",
      description: "Found sitting on the bedroom floor beside the bed. Says she slipped getting up. No visible injury.",
      actionTaken: "Helped back to bed with her daughter. Checked for pain and bruising. Daughter informed.",
      incidentStatus: "open",
    }),
    record("incident", emeka, tunde, dayAt(4, "09:10"), {
      incidentType: "complaint",
      severity: "minor",
      description: "Family said the caregiver arrived 40 minutes late on Monday.",
      actionTaken: "Apologised. Explained the traffic delay.",
      incidentStatus: "reviewed",
      reviewedBy: actor(staff.manager),
      reviewedAt: dayAt(3, "10:00"),
      reviewNotes: "Spoke with the family. Visit time moved to 9am to avoid traffic.",
    })
  );

  await CareRecord.create(records);
}

async function seedMedications(staff: Staff, patients: Patients) {
  const { amaka, ibrahim } = staff;
  const { adaeze, emeka, samuel, margaret } = patients;

  const medication = (
    patient: { _id: mongoose.Types.ObjectId },
    by: Member,
    daysAgo: number,
    fields: Record<string, unknown>
  ) => ({
    patient: patient._id,
    route: "By mouth",
    startDate: dayAt(daysAgo, "00:00"),
    createdAt: dayAt(daysAgo, "00:00"),
    createdBy: actor(by),
    ...fields,
  });

  const created = await Medication.create([
    medication(adaeze, amaka, 12, { name: "Amlodipine", dose: "5 mg", times: ["08:00"], instructions: "Check blood pressure first.", prescribedBy: "Dr. Okafor" }),
    medication(adaeze, amaka, 12, { name: "Metformin", dose: "500 mg", times: ["08:00", "20:00"], instructions: "Give with food.", prescribedBy: "Dr. Okafor" }),
    medication(emeka, amaka, 7, { name: "Paracetamol", dose: "1 g", times: ["08:00", "14:00", "20:00"], prescribedBy: "Dr. Lawal" }),
    medication(samuel, ibrahim, 18, { name: "Metformin", dose: "1 g", times: ["07:30", "19:30"], instructions: "Give with food.", prescribedBy: "Dr. Bello" }),
    medication(margaret, amaka, 5, { name: "Furosemide", dose: "40 mg", times: ["09:00"], prescribedBy: "Dr. Okafor" }),
  ]);

  const doses = [];
  for (const item of created) {
    const nurse = String(item.createdBy.id) === String(amaka._id) ? amaka : ibrahim;
    for (let daysAgo = 4; daysAgo >= 0; daysAgo--) {
      for (const time of item.times) {
        const scheduledFor = dayAt(daysAgo, time);
        // Leave today's later doses unrecorded so some are due and one is overdue.
        if (scheduledFor.getTime() > now - 3 * HOUR) continue;

        const refused = item.name === "Paracetamol" && daysAgo === 2 && time === "14:00";
        doses.push({
          medication: item._id,
          patient: item.patient,
          scheduledFor,
          status: refused ? "refused" : "given",
          note: refused ? "Said he had no pain and did not want it." : undefined,
          recordedBy: author(nurse),
          createdAt: new Date(scheduledFor.getTime() + 10 * MINUTE),
        });
      }
    }
  }

  await MedicationDose.create(doses);
}

async function seedVisits(staff: Staff, patients: Patients) {
  const { manager, amaka, ibrahim, blessing, tunde } = staff;
  const { adaeze, emeka, hauwa, samuel, margaret } = patients;
  const lagos = (offset: number) => ({
    latitude: 6.4474 + offset,
    longitude: 3.4553 + offset,
    accuracy: 18,
  });

  const completed = (
    patient: { _id: mongoose.Types.ObjectId; emergencyContact: { name: string; relationship: string } },
    by: Member,
    start: Date,
    minutes: number,
    seed: number,
    method: "code" | "gps" = "code"
  ) => ({
    patient: patient._id,
    staff: by._id,
    scheduledStart: start,
    scheduledEnd: new Date(start.getTime() + minutes * MINUTE),
    purpose: by.roles.includes(AdminRole.NURSE) ? "Nursing visit" : "Personal care",
    status: "completed",
    checkIn: {
      at: new Date(start.getTime() + 4 * MINUTE),
      method,
      location: lagos(seed / 1000),
      codeFailureReason: method === "gps" ? "The patient's phone was switched off" : undefined,
    },
    checkOut: {
      at: new Date(start.getTime() + (minutes - 3) * MINUTE),
      location: lagos(seed / 1000),
      signature: signatureImage(seed),
      signerName: patient.emergencyContact.name,
      signerRelationship: patient.emergencyContact.relationship,
    },
    createdBy: actor(manager),
  });

  const scheduled = (
    patient: { _id: mongoose.Types.ObjectId },
    by: Member,
    start: Date,
    minutes: number,
    fields: Record<string, unknown> = {}
  ) => ({
    patient: patient._id,
    staff: by._id,
    scheduledStart: start,
    scheduledEnd: new Date(start.getTime() + minutes * MINUTE),
    purpose: by.roles.includes(AdminRole.NURSE) ? "Nursing visit" : "Personal care",
    createdBy: actor(manager),
    ...fields,
  });

  const visits: Record<string, unknown>[] = [];
  for (let daysAgo = 3; daysAgo >= 1; daysAgo--) {
    visits.push(
      completed(adaeze, blessing, dayAt(daysAgo, "08:00"), 60, daysAgo),
      completed(adaeze, amaka, dayAt(daysAgo, "09:00"), 45, daysAgo + 3),
      completed(hauwa, blessing, dayAt(daysAgo, "10:00"), 90, daysAgo + 6, daysAgo === 2 ? "gps" : "code")
    );
  }
  visits.push(
    completed(emeka, tunde, dayAt(1, "08:30"), 60, 11),
    completed(samuel, ibrahim, dayAt(1, "16:00"), 45, 12, "gps"),
    scheduled(samuel, tunde, dayAt(1, "11:00"), 60),

    // Today: one finished, one under way, one late, the rest still to come.
    completed(margaret, amaka, ago(2 * HOUR + 10 * MINUTE), 40, 13),
    completed(emeka, tunde, ago(5 * HOUR), 60, 14),
    scheduled(adaeze, blessing, ago(35 * MINUTE), 75, {
      status: "in_progress",
      checkIn: { at: ago(31 * MINUTE), method: "code", location: lagos(0.004) },
    }),
    scheduled(samuel, ibrahim, ago(50 * MINUTE), 120),
    scheduled(adaeze, amaka, ahead(40 * MINUTE), 45),
    scheduled(hauwa, blessing, ahead(2 * HOUR), 90),
    scheduled(emeka, amaka, ahead(4 * HOUR), 45),
    scheduled(margaret, blessing, ahead(6 * HOUR), 60),

    scheduled(adaeze, blessing, dayAt(-1, "08:00"), 60),
    scheduled(adaeze, amaka, dayAt(-1, "09:00"), 45),
    scheduled(hauwa, blessing, dayAt(-1, "10:30"), 90),
    scheduled(samuel, ibrahim, dayAt(-1, "09:00"), 45),
    scheduled(emeka, tunde, dayAt(-1, "08:30"), 60),
    scheduled(margaret, amaka, dayAt(-1, "11:00"), 40)
  );

  await Visit.create(visits);
}

async function seedConsents(staff: Staff, patients: Patients) {
  const { amaka, ibrahim } = staff;
  const consent = (
    patient: Patients[keyof Patients],
    by: Member,
    title: string,
    statement: string,
    seed: number,
    signedByPatient = false
  ) => ({
    patient: patient._id,
    title,
    method: "electronic",
    statement,
    signerName: signedByPatient
      ? `${patient.firstName} ${patient.lastName}`
      : patient.emergencyContact.name,
    signerRelationship: signedByPatient ? "Patient" : patient.emergencyContact.relationship,
    signature: signatureImage(seed),
    signedAt: patient.admittedAt,
    recordedBy: actor(by),
  });

  const careStatement =
    "I agree to receive nursing and personal care at home, and to my health information being recorded and shared with the staff who care for me.";

  await Consent.create([
    consent(patients.adaeze, amaka, "Consent to care at home", careStatement, 21),
    consent(patients.emeka, amaka, "Consent to care at home", careStatement, 22, true),
    consent(patients.emeka, amaka, "Consent to wound photographs", "I agree to photographs of my wound being taken and kept in my record to track healing.", 23, true),
    consent(patients.hauwa, ibrahim, "Consent to care at home", careStatement, 24),
    consent(patients.samuel, ibrahim, "Consent to care at home", careStatement, 25, true),
  ]);
}

async function seedActivity(staff: Staff, patients: Patients) {
  const entry = (
    by: Member,
    createdAt: Date,
    description: string,
    patient: Patients[keyof Patients],
    action: "create" | "update" = "create"
  ) => ({
    type: action === "create" ? "care_create" : "care_update",
    module: "care",
    entities: [{ id: String(patient._id), name: "patient" }],
    performer: actor(by),
    description,
    metadata: {
      action,
      patientId: String(patient._id),
      patientName: `${patient.firstName} ${patient.lastName}`,
    },
    createdAt,
  });

  const { amaka, ibrahim, blessing, tunde, manager } = staff;
  const { adaeze, emeka, hauwa, samuel, margaret } = patients;

  await ActivityRecord.create([
    entry(manager, ago(26 * HOUR), "Scheduled today's visits", adaeze),
    entry(blessing, ago(26 * HOUR), "Recorded an incident report for Hauwa Abdullahi", hauwa),
    entry(tunde, ago(4 * HOUR), "Checked out of the visit to Emeka Okonkwo; signed by Ifeoma Okonkwo (Wife)", emeka, "update"),
    entry(blessing, ago(4 * HOUR), "Recorded a shift handover for Adaeze Nwosu", adaeze),
    entry(ibrahim, ago(3 * HOUR), "Recorded a nursing note for Samuel Adebayo", samuel),
    entry(amaka, ago(130 * MINUTE), "Checked in to the visit to Margaret Ekpo with the patient's code", margaret, "update"),
    entry(amaka, ago(95 * MINUTE), "Recorded a nursing note for Margaret Ekpo", margaret),
    entry(amaka, ago(93 * MINUTE), "Checked out of the visit to Margaret Ekpo; signed by Daniel Ekpo (Grandson)", margaret, "update"),
    entry(blessing, ago(31 * MINUTE), "Checked in to the visit to Adaeze Nwosu with the patient's code", adaeze, "update"),
  ]);
}

async function seedAlerts(staff: Staff, patients: Patients) {
  const { amaka, blessing } = staff;
  const { margaret, hauwa } = patients;

  await CareAlert.create([
    {
      type: "abnormal_vitals",
      severity: "high",
      title: "Abnormal vital signs",
      message: `Margaret Ekpo: Temperature 38.6°C (high), Pulse 118 bpm (high), Breathing rate 26/min (high), Oxygen saturation 90% (low). Recorded by ${amaka.name}.`,
      patient: margaret._id,
      staff: amaka._id,
      dedupeKey: "seed:abnormal_vitals:margaret",
      createdAt: ago(95 * MINUTE),
    },
    {
      type: "new_incident",
      severity: "high",
      title: "New incident: fall",
      message: `${blessing.name} reported a moderate incident for Hauwa Abdullahi: Found sitting on the bedroom floor beside the bed.`,
      patient: hauwa._id,
      staff: blessing._id,
      dedupeKey: "seed:new_incident:hauwa",
      createdAt: ago(26 * HOUR),
    },
  ]);

  // Missed visits, unrecorded medications, overdue notes and expiring licences.
  await careAlertService.sweep();
}

async function seed() {
  if (env.NODE_ENV === "production")
    throw new Error("The demo seed must not run against production");

  await mongoose.connect(env.DATABASE_URL);
  logger.info(`Seeding home care demo data into ${env.DATABASE_URL}`);

  await clearCareData();
  const staff = await seedStaff();
  const patients = await seedPatients(staff);

  await Promise.all([
    seedRecords(staff, patients),
    seedMedications(staff, patients),
    seedVisits(staff, patients),
    seedConsents(staff, patients),
    seedActivity(staff, patients),
  ]);
  await seedAlerts(staff, patients);

  logger.info("Home care demo data is ready");
  await mongoose.disconnect();
}

seed().catch((error) => {
  logger.error(`Home care seed failed: ${error.message}`);
  process.exit(1);
});
