import { useState } from "react";
import { FileSignature, FileText, Plus, Upload } from "lucide-react";

import { EmptyState, SectionCard } from "@/components/care/display";
import { FormDialog } from "@/components/care/FormDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetConsentsQuery, useGetDocumentsQuery } from "@/store/care-slice";
import { formatDateTime, formatDay } from "@/lib/care";
import { IConsent, IPatientDocument } from "@/types/care";
import type { PatientTabProps } from "@/pages/modules/care/PatientPage";

import { ConsentDialog } from "@/features/care/patient/documents/ConsentDialog";
import { UploadDocumentDialog } from "@/features/care/patient/documents/UploadDocumentDialog";
import {
  DOCUMENT_KINDS,
  PatientFile,
  formatFileSize,
  usePatientFileViewer,
} from "@/features/care/patient/documents/files";

const kindLabel = (category: IPatientDocument["category"]) =>
  DOCUMENT_KINDS.find((kind) => kind.value === category)?.label ?? "Other";

const signedWhen = (consent: IConsent) =>
  consent.method === "electronic"
    ? formatDateTime(consent.signedAt)
    : formatDay(consent.signedAt);

export function DocumentsTab({ patient }: PatientTabProps) {
  const documents = useGetDocumentsQuery(patient._id);
  const consents = useGetConsentsQuery(patient._id);
  const { openFile, openingId, previewDialog } = usePatientFileViewer();

  const [isUploading, setIsUploading] = useState(false);
  const [isAddingConsent, setIsAddingConsent] = useState(false);
  const [viewedConsent, setViewedConsent] = useState<IConsent | null>(null);

  const documentList = documents.data?.data ?? [];
  const consentList = consents.data?.data ?? [];

  return (
    <div className="space-y-4">
      <SectionCard
        title="Documents and photos"
        description="Discharge summaries, lab results, wound photos and other files."
        action={
          <Button size="sm" onClick={() => setIsUploading(true)}>
            <Upload />
            Upload
          </Button>
        }
        bodyClassName="p-0"
      >
        {documents.isLoading ? (
          <ListSkeleton />
        ) : documents.isError ? (
          <LoadError what="documents" />
        ) : documentList.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={FileText}
              title="No documents yet"
              description="Upload a discharge summary, a lab result or a photo to keep it with this record."
            />
          </div>
        ) : (
          <ul className="divide-y">
            {documentList.map((item) => (
              <DocumentRow
                key={item._id}
                item={item}
                isOpening={openingId === item._id}
                onOpen={() => openFile(item)}
              />
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard
        title="Consent forms"
        description="Signed on screen, or a photo of a signed paper form."
        action={
          <Button size="sm" onClick={() => setIsAddingConsent(true)}>
            <Plus />
            Add consent form
          </Button>
        }
        bodyClassName="p-0"
      >
        {consents.isLoading ? (
          <ListSkeleton />
        ) : consents.isError ? (
          <LoadError what="consent forms" />
        ) : consentList.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={FileSignature}
              title="No consent forms yet"
              description="The patient or a family member can sign on this screen, or you can upload a signed paper form."
            />
          </div>
        ) : (
          <ul className="divide-y">
            {consentList.map((consent) => (
              <ConsentRow
                key={consent._id}
                consent={consent}
                isOpening={openingId === consent.document?._id}
                onView={() => setViewedConsent(consent)}
                onOpenFile={openFile}
              />
            ))}
          </ul>
        )}
      </SectionCard>

      <UploadDocumentDialog
        open={isUploading}
        onOpenChange={setIsUploading}
        patientId={patient._id}
      />
      <ConsentDialog
        open={isAddingConsent}
        onOpenChange={setIsAddingConsent}
        patient={patient}
      />
      <ConsentViewDialog
        consent={viewedConsent}
        onClose={() => setViewedConsent(null)}
      />
      {previewDialog}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2 p-4">
      {Array.from({ length: 3 }).map((_, index) => (
        <Skeleton key={index} className="h-14 w-full" />
      ))}
    </div>
  );
}

function LoadError({ what }: { what: string }) {
  return (
    <p className="p-4 text-sm text-red-700">
      The {what} could not be loaded. Check your connection and open this tab
      again.
    </p>
  );
}

interface DocumentRowProps {
  item: IPatientDocument;
  isOpening: boolean;
  onOpen: () => void;
}

function DocumentRow({ item, isOpening, onOpen }: DocumentRowProps) {
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-words font-medium text-gray-900">
            {item.title}
          </span>
          <Badge>{kindLabel(item.category)}</Badge>
        </div>
        {item.note && (
          <p className="mt-0.5 whitespace-pre-line text-sm text-gray-600">
            {item.note}
          </p>
        )}
        <p className="mt-0.5 text-xs text-muted-foreground">
          Uploaded by {item.uploadedBy.name} on {formatDateTime(item.createdAt)} ·{" "}
          {formatFileSize(item.size)}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="self-start sm:self-center"
        isLoading={isOpening}
        onClick={onOpen}
      >
        Open
      </Button>
    </li>
  );
}

interface ConsentRowProps {
  consent: IConsent;
  isOpening: boolean;
  onView: () => void;
  onOpenFile: (file: PatientFile) => void;
}

function ConsentRow({ consent, isOpening, onView, onOpenFile }: ConsentRowProps) {
  const paperForm = consent.method === "paper" ? consent.document : null;

  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-words font-medium text-gray-900">
            {consent.title}
          </span>
          <Badge variant={consent.method === "electronic" ? "info" : "primary"}>
            {consent.method === "electronic" ? "Signed on screen" : "Paper form"}
          </Badge>
        </div>
        <p className="mt-0.5 text-sm text-gray-600">
          Signed by {consent.signerName} ({consent.signerRelationship}) on{" "}
          {signedWhen(consent)}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Recorded by {consent.recordedBy.name} on {formatDateTime(consent.createdAt)}
        </p>
      </div>
      {consent.method === "electronic" ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start sm:self-center"
          onClick={onView}
        >
          View
        </Button>
      ) : (
        paperForm && (
          <Button
            variant="outline"
            size="sm"
            className="self-start sm:self-center"
            isLoading={isOpening}
            onClick={() => onOpenFile(paperForm)}
          >
            Open form
          </Button>
        )
      )}
    </li>
  );
}

interface ConsentViewDialogProps {
  consent: IConsent | null;
  onClose: () => void;
}

function ConsentViewDialog({ consent, onClose }: ConsentViewDialogProps) {
  return (
    <FormDialog
      open={!!consent}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={consent?.title ?? ""}
      size="lg"
    >
      {consent && (
        <>
          <p className="whitespace-pre-line text-sm text-gray-900">
            {consent.statement}
          </p>
          {consent.signature && (
            <img
              src={consent.signature}
              alt={`Signature of ${consent.signerName}`}
              className="h-32 w-full rounded-md border bg-white object-contain"
            />
          )}
          <div className="text-sm text-gray-600">
            <p>
              Signed by{" "}
              <span className="font-medium text-gray-900">{consent.signerName}</span>{" "}
              ({consent.signerRelationship}) on {signedWhen(consent)}
            </p>
            <p>Recorded by {consent.recordedBy.name}</p>
          </div>
        </>
      )}
    </FormDialog>
  );
}
