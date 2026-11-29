import { useEffect, useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { Field, SelectField, TextareaField } from "@/components/care/fields";
import { SignaturePad } from "@/components/care/SignaturePad";
import { Input } from "@/components/ui/input";
import { useRecordConsentMutation } from "@/store/care-slice";
import { fullName, toDayString } from "@/lib/care";
import { cn, getRTKQueryErrorMessage } from "@/lib/utils";
import { IConsent, IPatient } from "@/types/care";

import { FileField, fileProblem } from "@/features/care/patient/documents/files";

type Signer = "patient" | "other";

const METHODS: Array<{ value: IConsent["method"]; label: string }> = [
  { value: "electronic", label: "Sign on screen" },
  { value: "paper", label: "Upload a signed paper form" },
];

const SIGNERS: Array<{ value: Signer; label: string }> = [
  { value: "patient", label: "The patient" },
  { value: "other", label: "A family member or someone else" },
];

const defaultStatement = (signer: Signer, patientName: string) =>
  signer === "patient"
    ? "I agree to receive care at home from the nurses and caregivers of this agency. I understand that information about my health and my care will be recorded, and shared with the staff who are caring for me."
    : `I agree that ${patientName} will receive care at home from the nurses and caregivers of this agency. I understand that information about their health and their care will be recorded, and shared with the staff who are caring for them.`;

// Noon, so the chosen day stays the same day in whichever timezone reads it.
const signedAtFor = (day: string) =>
  (day === toDayString() ? new Date() : new Date(`${day}T12:00`)).toISOString();

interface ConsentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patient: IPatient;
}

export function ConsentDialog({ open, onOpenChange, patient }: ConsentDialogProps) {
  const [recordConsent, { isLoading }] = useRecordConsentMutation();
  const patientName = fullName(patient);

  const [method, setMethod] = useState<IConsent["method"]>("electronic");
  const [title, setTitle] = useState("");
  // null until someone edits it, so the wording can follow who is signing.
  const [typedStatement, setTypedStatement] = useState<string | null>(null);
  const [signer, setSigner] = useState<Signer>("patient");
  const [signerName, setSignerName] = useState("");
  const [relationship, setRelationship] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [signedOn, setSignedOn] = useState("");

  useEffect(() => {
    if (!open) return;
    setMethod("electronic");
    setTitle("Consent to care at home");
    setTypedStatement(null);
    setSigner("patient");
    setSignerName(patientName);
    setRelationship("");
    setSignature(null);
    setFile(null);
    setFileError("");
    setSignedOn(toDayString());
  }, [open, patientName]);

  const statement = typedStatement ?? defaultStatement(signer, patientName);
  const isOnScreen = method === "electronic";

  const chooseMethod = (next: IConsent["method"]) => {
    setMethod(next);
    setSignature(null);
    setFile(null);
    setFileError("");
  };

  const chooseSigner = (next: Signer) => {
    setSigner(next);
    setSignerName(next === "patient" ? patientName : "");
  };

  const chooseFile = (chosen: File | null) => {
    setFile(chosen);
    setFileError(chosen ? fileProblem(chosen) : "");
  };

  const submit = async () => {
    const signerRelationship = signer === "patient" ? "Patient" : relationship.trim();

    if (!title.trim()) return toast.error("Give the consent form a title");
    if (!signerName.trim() || !signerRelationship)
      return toast.error("Say who signed and how they are related to the patient");

    let body: FormData | Record<string, string>;

    if (isOnScreen) {
      if (!statement.trim())
        return toast.error("Add the statement the person is agreeing to");
      if (!signature) return toast.error("A signature is needed. Sign in the box.");

      body = {
        title: title.trim(),
        statement: statement.trim(),
        signerName: signerName.trim(),
        signerRelationship,
        signature,
      };
    } else {
      const problem = fileProblem(file);
      if (!file || problem) return setFileError(problem);
      if (!signedOn) return toast.error("Enter the date the form was signed");

      body = new FormData();
      body.append("file", file);
      body.append("title", title.trim());
      body.append("signerName", signerName.trim());
      body.append("signerRelationship", signerRelationship);
      body.append("signedAt", signedAtFor(signedOn));
    }

    try {
      await recordConsent({ patientId: patient._id, body }).unwrap();
      toast.success("Consent form saved");
      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not save the consent form");
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add consent form"
      submitLabel="Save consent form"
      isLoading={isLoading}
      submitDisabled={isLoading}
      onSubmit={submit}
      size="lg"
    >
      <div className="flex flex-col rounded-md border bg-white p-0.5 sm:flex-row">
        {METHODS.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => chooseMethod(option.value)}
            className={cn(
              "flex-1 rounded px-3 py-2 text-sm font-medium transition-colors",
              method === option.value
                ? "bg-blue-600 text-white"
                : "text-gray-600 hover:bg-gray-100"
            )}
          >
            {option.label}
          </button>
        ))}
      </div>

      <Input
        label="Title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />

      {isOnScreen ? (
        <TextareaField
          label="What the person is agreeing to"
          hint="Read this to the person before they sign."
          rows={5}
          value={statement}
          onChange={(event) => setTypedStatement(event.target.value)}
        />
      ) : (
        <FileField
          label="Photo or scan of the signed form"
          file={file}
          onChange={chooseFile}
          error={fileError}
        />
      )}

      <SelectField
        label={isOnScreen ? "Who is signing" : "Who signed"}
        value={signer}
        onChange={chooseSigner}
        options={SIGNERS}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label={isOnScreen ? "Name of the person signing" : "Name of the person who signed"}
          value={signerName}
          onChange={(event) => setSignerName(event.target.value)}
        />
        {signer === "other" && (
          <Input
            label="Relationship to the patient"
            placeholder="For example: daughter, husband"
            value={relationship}
            onChange={(event) => setRelationship(event.target.value)}
          />
        )}
        {!isOnScreen && (
          <Input
            type="date"
            label="Date signed"
            max={toDayString()}
            value={signedOn}
            onChange={(event) => setSignedOn(event.target.value)}
          />
        )}
      </div>

      {isOnScreen && (
        <Field label="Signature">
          <SignaturePad onChange={setSignature} />
        </Field>
      )}
    </FormDialog>
  );
}
