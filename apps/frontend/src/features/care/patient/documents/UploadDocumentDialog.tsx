import { useEffect, useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { SelectField, TextareaField } from "@/components/care/fields";
import { Input } from "@/components/ui/input";
import { useUploadDocumentMutation } from "@/store/care-slice";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { IPatientDocument } from "@/types/care";

import {
  DOCUMENT_KINDS,
  FileField,
  fileProblem,
} from "@/features/care/patient/documents/files";

const withoutExtension = (filename: string) => filename.replace(/\.[^.]+$/, "");

interface UploadDocumentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
}

export function UploadDocumentDialog({
  open,
  onOpenChange,
  patientId,
}: UploadDocumentDialogProps) {
  const [uploadDocument, { isLoading }] = useUploadDocumentMutation();
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [category, setCategory] = useState<IPatientDocument["category"] | "">("");
  const [title, setTitle] = useState("");
  const [isTitleTyped, setIsTitleTyped] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setFileError("");
    setCategory("");
    setTitle("");
    setIsTitleTyped(false);
    setNote("");
  }, [open]);

  const chooseFile = (chosen: File | null) => {
    setFile(chosen);
    setFileError(chosen ? fileProblem(chosen) : "");
    if (chosen && !isTitleTyped) setTitle(withoutExtension(chosen.name));
  };

  const submit = async () => {
    const problem = fileProblem(file);
    if (!file || problem) return setFileError(problem);
    if (!category) return toast.error("Choose what kind of document this is");

    const body = new FormData();
    body.append("file", file);
    body.append("category", category);
    body.append("title", title.trim());
    body.append("note", note.trim());

    try {
      await uploadDocument({ patientId, body }).unwrap();
      toast.success("Document uploaded");
      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not upload the document");
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Upload a document or photo"
      submitLabel="Upload"
      isLoading={isLoading}
      submitDisabled={isLoading}
      onSubmit={submit}
    >
      <FileField label="File" file={file} onChange={chooseFile} error={fileError} />
      <SelectField
        label="What kind of document"
        value={category}
        onChange={setCategory}
        options={DOCUMENT_KINDS}
      />
      <Input
        label="Title"
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
          setIsTitleTyped(true);
        }}
      />
      <TextareaField
        label="Note (optional)"
        rows={2}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
    </FormDialog>
  );
}
