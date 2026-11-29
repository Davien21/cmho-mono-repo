export interface IVitals {
  temperature?: number;
  pulse?: number;
  respiratoryRate?: number;
  systolic?: number;
  diastolic?: number;
  oxygenSaturation?: number;
  bloodGlucose?: number;
}

const VITAL_RANGES: Array<{
  key: keyof IVitals;
  label: string;
  unit: string;
  low?: number;
  high?: number;
}> = [
  { key: "temperature", label: "Temperature", unit: "°C", low: 35, high: 38 },
  { key: "pulse", label: "Pulse", unit: " bpm", low: 50, high: 110 },
  {
    key: "respiratoryRate",
    label: "Breathing rate",
    unit: "/min",
    low: 10,
    high: 24,
  },
  { key: "systolic", label: "Systolic BP", unit: " mmHg", low: 90, high: 160 },
  { key: "diastolic", label: "Diastolic BP", unit: " mmHg", low: 50, high: 100 },
  { key: "oxygenSaturation", label: "Oxygen saturation", unit: "%", low: 92 },
  {
    key: "bloodGlucose",
    label: "Blood glucose",
    unit: " mmol/L",
    low: 3.9,
    high: 13.9,
  },
];

export function findAbnormalVitals(vitals?: IVitals | null) {
  if (!vitals) return [];

  return VITAL_RANGES.flatMap(({ key, label, unit, low, high }) => {
    const value = vitals[key];
    if (value === undefined || value === null) return [];
    if (low !== undefined && value < low) return [`${label} ${value}${unit} (low)`];
    if (high !== undefined && value > high)
      return [`${label} ${value}${unit} (high)`];
    return [];
  });
}

const DRUG_FAMILIES: string[][] = [
  [
    "penicillin",
    "amoxicillin",
    "amoxil",
    "ampicillin",
    "ampiclox",
    "augmentin",
    "co-amoxiclav",
    "flucloxacillin",
    "cloxacillin",
    "piperacillin",
  ],
  [
    "cephalosporin",
    "ceftriaxone",
    "cefuroxime",
    "cefixime",
    "cephalexin",
    "cefpodoxime",
  ],
  [
    "sulfa",
    "sulpha",
    "sulfonamide",
    "sulfamethoxazole",
    "co-trimoxazole",
    "cotrimoxazole",
    "septrin",
    "sulfadoxine",
    "fansidar",
  ],
  [
    "nsaid",
    "ibuprofen",
    "diclofenac",
    "naproxen",
    "aspirin",
    "piroxicam",
    "ketoprofen",
    "celecoxib",
    "meloxicam",
  ],
  ["opioid", "morphine", "codeine", "tramadol", "pethidine", "fentanyl", "oxycodone"],
  ["quinolone", "ciprofloxacin", "levofloxacin", "ofloxacin", "moxifloxacin"],
  ["macrolide", "erythromycin", "azithromycin", "clarithromycin"],
  ["statin", "atorvastatin", "simvastatin", "rosuvastatin"],
  ["ace inhibitor", "lisinopril", "enalapril", "ramipril", "captopril"],
];

const normalise = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();

const familyOf = (term: string) =>
  DRUG_FAMILIES.find((family) =>
    family.some((drug) => term.includes(drug) || (term.length > 3 && drug.includes(term)))
  );

// Returns the recorded allergy the medication clashes with, if any.
export function findAllergyClash(medicationName: string, allergies: string[] = []) {
  const medication = normalise(medicationName);
  if (!medication) return null;

  const medicationFamily = familyOf(medication);

  for (const allergy of allergies) {
    const term = normalise(allergy);
    if (term.length < 3) continue;

    if (medication.includes(term) || term.includes(medication)) return allergy;
    if (medicationFamily && medicationFamily === familyOf(term)) return allergy;
  }

  return null;
}
