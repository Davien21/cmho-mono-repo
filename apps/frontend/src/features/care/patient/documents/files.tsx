import { useEffect, useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { Field } from "@/components/care/fields";
import { fetchPatientFile } from "@/lib/care";
import { IPatientDocument } from "@/types/care";

export const DOCUMENT_KINDS: Array<{
  value: IPatientDocument["category"];
  label: string;
}> = [
  { value: "discharge_summary", label: "Discharge summary" },
  { value: "lab_result", label: "Lab result" },
  { value: "wound_photo", label: "Wound photo" },
  { value: "consent_form", label: "Consent form" },
  { value: "other", label: "Other" },
];

const MAX_FILE_BYTES = 10 * 1024 * 1024;

export const formatFileSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export const fileProblem = (file: File | null) => {
  if (!file) return "Choose a file";
  if (file.size > MAX_FILE_BYTES)
    return `This file is ${formatFileSize(file.size)}. The limit is 10 MB.`;
  return "";
};

interface FileFieldProps {
  label: string;
  file: File | null;
  onChange: (file: File | null) => void;
  error?: string;
}

export function FileField({ label, file, onChange, error }: FileFieldProps) {
  return (
    <Field
      label={label}
      error={error}
      hint={
        file
          ? formatFileSize(file.size)
          : "A photo, a PDF or a Word document, up to 10 MB. On a phone you can take a photo."
      }
    >
      <input
        type="file"
        accept="image/*,application/pdf,.doc,.docx"
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
        className="block w-full rounded-md border border-input text-sm text-gray-700 file:mr-3 file:border-0 file:bg-slate-100 file:px-3 file:py-2.5 file:text-sm file:font-medium file:text-gray-900"
      />
    </Field>
  );
}

export type PatientFile = Pick<
  IPatientDocument,
  "_id" | "title" | "filename" | "mimeType"
>;

function saveFile(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
}

// Opens a patient file: photos in a preview, PDFs in a new tab, Word documents
// as a download. `previewDialog` must be rendered by the caller.
export function usePatientFileViewer() {
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ url: string; file: PatientFile } | null>(
    null
  );

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview]
  );

  const openFile = async (file: PatientFile) => {
    // The tab is opened before the file is fetched: a browser blocks a new tab
    // that opens after a wait.
    const tab = file.mimeType === "application/pdf" ? window.open("", "_blank") : null;

    setOpeningId(file._id);
    try {
      const url = await fetchPatientFile(file._id);

      if (file.mimeType.startsWith("image/")) {
        setPreview({ url, file });
        return;
      }

      if (tab) tab.location.replace(url);
      else saveFile(url, file.filename);
      // Long enough for the new tab or the download to read the file.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      tab?.close();
      toast.error(
        error instanceof Error ? error.message : "The file could not be opened"
      );
    } finally {
      setOpeningId(null);
    }
  };

  const previewDialog = (
    <FilePreviewDialog preview={preview} onClose={() => setPreview(null)} />
  );

  return { openFile, openingId, previewDialog };
}

interface FilePreviewDialogProps {
  preview: { url: string; file: PatientFile } | null;
  onClose: () => void;
}

function FilePreviewDialog({ preview, onClose }: FilePreviewDialogProps) {
  const [cannotShow, setCannotShow] = useState(false);

  useEffect(() => setCannotShow(false), [preview]);

  return (
    <FormDialog
      open={!!preview}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={preview?.file.title ?? ""}
      size="lg"
    >
      {preview && (
        <>
          {cannotShow ? (
            <p className="text-sm text-muted-foreground">
              This photo cannot be shown in this browser. Download it to see it.
            </p>
          ) : (
            <img
              src={preview.url}
              alt={preview.file.title}
              onError={() => setCannotShow(true)}
              className="mx-auto max-h-[60vh] w-auto max-w-full rounded-md"
            />
          )}
          <a
            href={preview.url}
            download={preview.file.filename}
            className="inline-block text-sm font-medium text-blue-700"
          >
            Download
          </a>
        </>
      )}
    </FormDialog>
  );
}
