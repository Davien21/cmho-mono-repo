import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Plus, Search, Users } from "lucide-react";

import { CarePage } from "@/components/care/CarePage";
import { EmptyState } from "@/components/care/display";
import { PatientFormDialog } from "@/components/care/PatientFormDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebounce } from "@/hooks/use-debounce";
import { useGetPatientsQuery } from "@/store/care-slice";
import { ageOf, fullName, useCareUser } from "@/lib/care";
import { cn } from "@/lib/utils";
import { IPatient } from "@/types/care";

const FILTERS = [
  { value: "active", label: "Receiving care" },
  { value: "discharged", label: "Discharged" },
  { value: "", label: "All" },
];

export default function PatientsPage() {
  const navigate = useNavigate();
  const { isManager } = useCareUser();
  const [status, setStatus] = useState("active");
  const [search, setSearch] = useState("");
  const [isRegistering, setIsRegistering] = useState(false);
  const debouncedSearch = useDebounce(search, 300);

  const { data, isLoading } = useGetPatientsQuery({
    status: status || undefined,
    search: debouncedSearch || undefined,
    limit: 100,
  });
  const patients = data?.data.data ?? [];

  return (
    <CarePage>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-gray-600 sm:text-base">
            {isManager
              ? "Everyone the agency is caring for, or has cared for."
              : "The patients assigned to you."}
          </p>
          {isManager && (
            <Button onClick={() => setIsRegistering(true)}>
              <Plus />
              Register patient
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name, patient number or phone"
              className="h-10 w-full rounded-md border border-input bg-white pl-9 pr-3 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
          <div className="flex rounded-md border bg-white p-0.5">
            {FILTERS.map((filter) => (
              <button
                key={filter.label}
                onClick={() => setStatus(filter.value)}
                className={cn(
                  "rounded px-3 py-1.5 text-sm font-medium transition-colors",
                  status === filter.value
                    ? "bg-blue-600 text-white"
                    : "text-gray-600 hover:bg-gray-100"
                )}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>

        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-20 w-full rounded-lg" />
            ))}
          </div>
        ) : patients.length === 0 ? (
          <EmptyState
            icon={Users}
            title={search ? "No patient matches that search" : "No patients here yet"}
            description={
              isManager
                ? "Register a patient to start recording their care."
                : "A manager assigns patients to you. They will appear here."
            }
          />
        ) : (
          <ul className="divide-y rounded-lg border bg-white shadow-sm">
            {patients.map((patient) => (
              <PatientRow
                key={patient._id}
                patient={patient}
                onOpen={() => navigate(`/care/patients/${patient._id}`)}
              />
            ))}
          </ul>
        )}
      </div>

      <PatientFormDialog
        open={isRegistering}
        onOpenChange={setIsRegistering}
        onSaved={(patient) => navigate(`/care/patients/${patient._id}`)}
      />
    </CarePage>
  );
}

function PatientRow({ patient, onOpen }: { patient: IPatient; onOpen: () => void }) {
  const staff = patient.assignedStaff.map((entry) => entry.staff?.name).filter(Boolean);

  return (
    <li>
      <button
        onClick={onOpen}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-gray-50"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-gray-900">{fullName(patient)}</span>
            <span className="text-xs text-muted-foreground">
              {patient.patientNumber}
            </span>
            {patient.status === "discharged" && <Badge>Discharged</Badge>}
            {patient.allergies.map((allergy) => (
              <Badge key={allergy} variant="danger">
                Allergy: {allergy}
              </Badge>
            ))}
          </div>
          <p className="mt-0.5 truncate text-sm text-gray-600">
            {ageOf(patient.dateOfBirth)} years · {patient.reasonForCare}
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {staff.length ? `Cared for by ${staff.join(", ")}` : "No staff assigned"}
          </p>
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
  );
}
