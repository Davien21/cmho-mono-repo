import { useEffect, useState } from "react";
import { Loader2, MapPin, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DemoCodeNote } from "@/components/care/display";
import { Field, SelectField } from "@/components/care/fields";
import { SignaturePad } from "@/components/care/SignaturePad";
import {
  useCheckInVisitMutation,
  useCheckOutVisitMutation,
  useSendCheckInCodeMutation,
} from "@/store/care-slice";
import { fullName, getCurrentLocation } from "@/lib/care";
import { cn, getRTKQueryErrorMessage } from "@/lib/utils";
import { ICodeDelivery, ILocation, IVisit } from "@/types/care";

interface StepProps {
  visit: IVisit;
  onDone: () => void;
}

interface ChoiceProps<T extends string> {
  label: string;
  value: T | "";
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string }>;
}

function Choice<T extends string>({ label, value, onChange, options }: ChoiceProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className="space-y-2">
      <p className="text-sm font-medium">{label}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((option) => {
          const selected = option.value === value;

          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(option.value)}
              className={cn(
                "flex min-h-12 items-center gap-2 rounded-md border px-3 py-2 text-left text-sm font-medium transition-colors",
                selected
                  ? "border-blue-600 bg-blue-50 text-blue-900"
                  : "border-input bg-white text-gray-700 hover:bg-gray-50"
              )}
            >
              <span
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded-full border",
                  selected ? "border-blue-600" : "border-gray-400"
                )}
              >
                {selected && <span className="size-2 rounded-full bg-blue-600" />}
              </span>
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function StepError({ children }: { children: string }) {
  if (!children) return null;

  return (
    <p role="alert" className="flex items-start gap-2 text-sm text-red-700">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}

type Recipient = "patient" | "emergency_contact";

const RECIPIENTS: Array<{ value: Recipient; label: string }> = [
  { value: "patient", label: "The patient" },
  { value: "emergency_contact", label: "The patient's emergency contact" },
];

const OTHER_REASON = "Other";
const CODE_NOT_ARRIVED = "The code did not arrive";
const CODE_FAILURE_REASONS = [
  "The patient's phone is switched off",
  "No network to receive the code",
  CODE_NOT_ARRIVED,
  "Nobody could read out the code",
  OTHER_REASON,
].map((reason) => ({ value: reason, label: reason }));

export function CheckInStep({ visit, onDone }: StepProps) {
  const [sendCode, { isLoading: isSending }] = useSendCheckInCodeMutation();
  const [checkIn, { isLoading: isCheckingIn }] = useCheckInVisitMutation();
  const [usesLocation, setUsesLocation] = useState(false);
  const [recipient, setRecipient] = useState<Recipient | "">("");
  const [delivery, setDelivery] = useState<ICodeDelivery | null>(null);
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [otherReason, setOtherReason] = useState("");
  const [isLocating, setIsLocating] = useState(false);
  const [sendError, setSendError] = useState("");
  const [error, setError] = useState("");

  const codeWasSent = !!delivery && (delivery.delivered || !!delivery.demoCode);

  const switchTo = (location: boolean) => {
    setUsesLocation(location);
    setError("");
  };

  const send = async () => {
    if (!recipient) return setSendError("Choose who should receive the code");
    setSendError("");

    try {
      const result = await sendCode({ id: visit._id, recipient }).unwrap();
      setDelivery(result.data);
      setCode("");
      setError("");
    } catch (failure) {
      setSendError(getRTKQueryErrorMessage(failure) || "The code could not be sent");
    }
  };

  const finish = async (
    proof: { code: string } | { location: ILocation; codeFailureReason: string }
  ) => {
    try {
      await checkIn({ id: visit._id, ...proof }).unwrap();
      toast.success(`Checked in to the visit to ${fullName(visit.patient)}`);
      onDone();
    } catch (failure) {
      setError(getRTKQueryErrorMessage(failure) || "Could not check in");
    }
  };

  const checkInWithCode = () => {
    if (code.length !== 6) return setError("Enter the 6-digit code");
    setError("");
    return finish({ code });
  };

  const checkInWithLocation = async () => {
    const codeFailureReason = reason === OTHER_REASON ? otherReason.trim() : reason;
    if (!codeFailureReason) return setError("Say why the code is not working");

    setError("");
    setIsLocating(true);
    const result = await getCurrentLocation();
    setIsLocating(false);

    if (!result.location)
      return setError(
        `${result.error}. Turn on location on this phone and try again. You can only check in with the code or your location.`
      );

    return finish({ location: result.location, codeFailureReason });
  };

  if (usesLocation)
    return (
      <>
        <p className="text-sm text-gray-600">
          Use this only when the code cannot be used. Your location is saved with
          the visit to show you were at the patient's home.
        </p>
        <SelectField
          label="Why is the code not working?"
          value={reason}
          onChange={setReason}
          placeholder="Choose a reason"
          options={CODE_FAILURE_REASONS}
        />
        {reason === OTHER_REASON && (
          <Input
            label="What happened?"
            value={otherReason}
            onChange={(event) => setOtherReason(event.target.value)}
          />
        )}
        <StepError>{error}</StepError>
        <Button
          type="submit"
          size="lg"
          className="w-full"
          isLoading={isLocating || isCheckingIn}
          onClick={checkInWithLocation}
        >
          {isLocating ? "Finding your location" : "Check in with my location"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="w-full"
          onClick={() => switchTo(false)}
        >
          Use the code instead
        </Button>
      </>
    );

  return (
    <>
      <section className="space-y-3">
        <Choice
          label="1. Who should receive the code?"
          value={recipient}
          onChange={setRecipient}
          options={RECIPIENTS}
        />
        <Button
          type="button"
          variant={codeWasSent ? "outline" : "primary"}
          className="h-11 w-full"
          isLoading={isSending}
          onClick={send}
        >
          {delivery ? "Send a new code" : "Send code"}
        </Button>
        <StepError>{sendError}</StepError>

        {delivery && codeWasSent && (
          <p className="text-sm text-gray-700">
            A code was sent by {delivery.channel === "email" ? "email" : "text"} to{" "}
            <span className="font-medium">{delivery.recipientName}</span> (
            {delivery.sentTo}). It works for 10 minutes.
          </p>
        )}
        {delivery && <DemoCodeNote code={delivery.demoCode} sentTo={delivery.recipientName} />}
        {delivery && !codeWasSent && (
          <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <p>
              The code could not be sent to {delivery.recipientName || "them"}. Try
              the other person, or check in with your location.
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setReason(CODE_NOT_ARRIVED);
                switchTo(true);
              }}
            >
              Check in with my location
            </Button>
          </div>
        )}
      </section>

      <section className="space-y-3 border-t pt-4">
        <Input
          label="2. Enter the code they read out to you"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          className="h-12 text-center font-mono text-2xl tracking-[0.4em] md:text-2xl"
        />
        <StepError>{error}</StepError>
        <Button
          type="submit"
          size="lg"
          className="w-full"
          isLoading={isCheckingIn}
          onClick={checkInWithCode}
        >
          Check in
        </Button>
      </section>

      <Button
        type="button"
        variant="ghost"
        className="w-full"
        onClick={() => switchTo(true)}
      >
        The code is not working
      </Button>
    </>
  );
}

type Signer = "patient" | "family";

const SIGNERS: Array<{ value: Signer; label: string }> = [
  { value: "patient", label: "The patient" },
  { value: "family", label: "A family member" },
];

type LocationReading = Awaited<ReturnType<typeof getCurrentLocation>>;

export function CheckOutStep({ visit, onDone }: StepProps) {
  const [checkOut, { isLoading }] = useCheckOutVisitMutation();
  const [reading, setReading] = useState<LocationReading | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [signer, setSigner] = useState<Signer | "">("");
  const [name, setName] = useState("");
  const [relationship, setRelationship] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let isCurrent = true;
    setReading(null);
    getCurrentLocation().then((result) => {
      if (isCurrent) setReading(result);
    });

    return () => {
      isCurrent = false;
    };
  }, [attempt]);

  const submit = async () => {
    const signerName = signer === "patient" ? fullName(visit.patient) : name.trim();
    const signerRelationship = signer === "patient" ? "Patient" : relationship.trim();

    if (!reading) return setError("Wait for the location check to finish");
    if (!signer) return setError("Choose who is signing");
    if (!signerName || !signerRelationship)
      return setError("Enter the family member's name and their relationship to the patient");
    if (!signature) return setError("A signature is needed to check out");
    setError("");

    try {
      await checkOut({
        id: visit._id,
        ...(reading.location
          ? { location: reading.location }
          : { locationError: reading.error }),
        signature,
        signerName,
        signerRelationship,
      }).unwrap();

      toast.success("Checked out");
      onDone();
    } catch (failure) {
      setError(getRTKQueryErrorMessage(failure) || "Could not check out");
    }
  };

  return (
    <>
      <LocationStatus reading={reading} onRetry={() => setAttempt(attempt + 1)} />

      <Choice
        label="Who is signing?"
        value={signer}
        onChange={(next) => {
          setSigner(next);
          setSignature(null);
        }}
        options={SIGNERS}
      />

      {signer === "family" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Their name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            label="Relationship to the patient"
            placeholder="For example: daughter"
            value={relationship}
            onChange={(event) => setRelationship(event.target.value)}
          />
        </div>
      )}

      {signer && (
        <Field
          label="Signature"
          hint={
            signer === "patient"
              ? `Ask ${fullName(visit.patient)} to sign in the box with a finger.`
              : "Ask them to sign in the box with a finger."
          }
        >
          <SignaturePad key={signer} onChange={setSignature} />
        </Field>
      )}

      <StepError>{error}</StepError>
      <Button
        type="submit"
        size="lg"
        className="w-full"
        isLoading={isLoading}
        disabled={!reading || isLoading}
        onClick={submit}
      >
        Check out
      </Button>
    </>
  );
}

function LocationStatus({
  reading,
  onRetry,
}: {
  reading: LocationReading | null;
  onRetry: () => void;
}) {
  if (!reading)
    return (
      <p className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm text-gray-600">
        <Loader2 className="size-4 shrink-0 animate-spin" />
        Finding your location
      </p>
    );

  if (reading.location)
    return (
      <p className="flex items-center gap-2 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
        <MapPin className="size-4 shrink-0" />
        Location recorded
      </p>
    );

  return (
    <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <p>
        <span className="font-medium">Location not recorded.</span> {reading.error}.
        You can still check out: this reason is saved with the visit.
      </p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
