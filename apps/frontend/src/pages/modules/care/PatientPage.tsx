import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, MapPin, Phone, TriangleAlert } from "lucide-react";

import { CarePage } from "@/components/care/CarePage";
import { EmptyState } from "@/components/care/display";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useGetPatientQuery } from "@/store/care-slice";
import { ageOf, fullName, humanize, useCareUser } from "@/lib/care";
import { IPatient } from "@/types/care";

import { OverviewTab } from "@/features/care/patient/OverviewTab";
import { CarePlanTab } from "@/features/care/patient/CarePlanTab";
import { AssessmentsTab } from "@/features/care/patient/AssessmentsTab";
import { NursingNotesTab } from "@/features/care/patient/NursingNotesTab";
import { MedicationsTab } from "@/features/care/patient/MedicationsTab";
import { ChecklistTab } from "@/features/care/patient/ChecklistTab";
import { HandoverTab } from "@/features/care/patient/HandoverTab";
import { IncidentsTab } from "@/features/care/patient/IncidentsTab";
import { VisitsTab } from "@/features/care/patient/VisitsTab";
import { DocumentsTab } from "@/features/care/patient/DocumentsTab";
import { ProgressTab } from "@/features/care/patient/ProgressTab";

export interface PatientTabProps {
  patient: IPatient;
}

const TABS: Array<{
  value: string;
  label: string;
  Component: (props: PatientTabProps) => JSX.Element | null;
  // Nurses and managers only; caregivers see what their job needs.
  clinicianOnly?: boolean;
}> = [
  { value: "overview", label: "Overview", Component: OverviewTab },
  { value: "care-plan", label: "Care plan", Component: CarePlanTab },
  { value: "assessments", label: "Assessments", Component: AssessmentsTab, clinicianOnly: true },
  { value: "notes", label: "Nursing notes", Component: NursingNotesTab, clinicianOnly: true },
  { value: "medications", label: "Medications", Component: MedicationsTab, clinicianOnly: true },
  { value: "checklist", label: "Daily checklist", Component: ChecklistTab },
  { value: "handover", label: "Handover", Component: HandoverTab },
  { value: "incidents", label: "Incidents", Component: IncidentsTab },
  { value: "visits", label: "Visits", Component: VisitsTab },
  { value: "documents", label: "Documents", Component: DocumentsTab, clinicianOnly: true },
  { value: "progress", label: "Progress", Component: ProgressTab, clinicianOnly: true },
];

export default function PatientPage() {
  const { id = "" } = useParams();
  const { isClinician } = useCareUser();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data, isLoading, isError } = useGetPatientQuery(id);
  const patient = data?.data;

  const tabs = TABS.filter((tab) => isClinician || !tab.clinicianOnly);
  const requested = searchParams.get("tab");
  const activeTab = tabs.some((tab) => tab.value === requested)
    ? requested!
    : "overview";

  return (
    <CarePage>
      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 w-full rounded-lg" />
          <Skeleton className="h-64 w-full rounded-lg" />
        </div>
      ) : isError || !patient ? (
        <EmptyState
          title="This patient record is not available"
          description="It may not exist, or the patient is not assigned to you."
          action={
            <Link to="/care/patients" className="text-sm font-medium text-blue-600">
              Back to patients
            </Link>
          }
        />
      ) : (
        <div className="min-w-0 space-y-4">
          <PatientHeader patient={patient} />

          <Tabs
            value={activeTab}
            onValueChange={(tab) => setSearchParams({ tab }, { replace: true })}
          >
            <div className="overflow-x-auto">
              <TabsList className="h-auto w-max justify-start sm:w-full sm:flex-wrap">
                {tabs.map((tab) => (
                  <TabsTrigger key={tab.value} value={tab.value} className="py-1.5">
                    {tab.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>

            {tabs.map(({ value, Component }) => (
              <TabsContent key={value} value={value} className="mt-4">
                <Component patient={patient} />
              </TabsContent>
            ))}
          </Tabs>
        </div>
      )}
    </CarePage>
  );
}

function PatientHeader({ patient }: PatientTabProps) {
  return (
    <header className="rounded-lg border bg-white p-4 shadow-sm">
      <Link
        to="/care/patients"
        className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-gray-900"
      >
        <ArrowLeft className="size-3" />
        Patients
      </Link>

      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-gray-900">{fullName(patient)}</h1>
        <span className="text-sm text-muted-foreground">{patient.patientNumber}</span>
        <Badge variant={patient.status === "active" ? "success" : "primary"}>
          {patient.status === "active" ? "Receiving care" : "Discharged"}
        </Badge>
      </div>

      <p className="mt-1 text-sm text-gray-600">
        {ageOf(patient.dateOfBirth)} years{patient.dobEstimated ? " (estimated)" : ""}{" "}
        · {humanize(patient.gender)}
      </p>

      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600">
        <a href={`tel:${patient.phone}`} className="inline-flex items-center gap-1">
          <Phone className="size-3.5" />
          {patient.phone}
        </a>
        <span className="inline-flex items-center gap-1">
          <MapPin className="size-3.5" />
          {patient.address}
        </span>
      </div>

      {patient.allergies.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <TriangleAlert className="size-4" />
          <span className="font-semibold">Allergies:</span>
          {patient.allergies.join(", ")}
        </div>
      )}
    </header>
  );
}
