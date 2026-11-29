import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import {
  useResendLoginCodeMutation,
  useVerifyLoginCodeMutation,
} from "@/store/auth-slice";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { ITwoStepChallenge } from "@/types/care";
import { DemoCodeNote } from "@/components/care/display";

interface TwoStepCodeFormProps {
  challenge: ITwoStepChallenge;
  onVerified: () => void;
  onCancel: () => void;
}

// The second step of signing in: the code sent to the staff member's phone or email.
export function TwoStepCodeForm({
  challenge: initialChallenge,
  onVerified,
  onCancel,
}: TwoStepCodeFormProps) {
  const [challenge, setChallenge] = useState(initialChallenge);
  const [code, setCode] = useState("");
  const [verify, { isLoading }] = useVerifyLoginCodeMutation();
  const [resend, { isLoading: isResending }] = useResendLoginCodeMutation();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();

    try {
      await verify({ challengeId: challenge.challengeId, code }).unwrap();
      onVerified();
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "That code is not correct");
      setCode("");
    }
  };

  const sendNewCode = async () => {
    try {
      const response = await resend({
        challengeId: challenge.challengeId,
      }).unwrap();
      setChallenge(response.data);
      setCode("");
      toast.success("We sent a new code");
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not send a new code");
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="text-center">
        <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-blue-100">
          <ShieldCheck className="size-6 text-blue-600" />
        </div>
        <h2 className="text-xl font-bold text-gray-900">Enter your code</h2>
        <p className="mt-1 text-sm text-gray-600">
          We sent a 6-digit code by {challenge.channel === "sms" ? "text" : "email"}{" "}
          to <span className="font-medium">{challenge.sentTo}</span>. It expires
          in 10 minutes.
        </p>
      </div>

      <DemoCodeNote code={challenge.demoCode} />

      <input
        value={code}
        onChange={(event) =>
          setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
        }
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        aria-label="6-digit code"
        placeholder="000000"
        className="w-full rounded-lg border border-gray-300 px-4 py-3 text-center font-mono text-2xl tracking-[0.5em] focus:border-transparent focus:ring-2 focus:ring-blue-500"
      />

      <button
        type="submit"
        disabled={isLoading || code.length !== 6}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-3 text-base font-semibold text-white transition-all duration-200 hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-300"
      >
        {isLoading ? (
          <div className="size-5 animate-spin rounded-full border-2 border-white border-t-transparent" />
        ) : (
          "Verify and sign in"
        )}
      </button>

      <div className="flex items-center justify-between text-sm">
        <button
          type="button"
          onClick={onCancel}
          className="font-medium text-gray-600 hover:text-gray-900"
        >
          Back
        </button>
        <button
          type="button"
          onClick={sendNewCode}
          disabled={isResending}
          className="font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
        >
          Send a new code
        </button>
      </div>
    </form>
  );
}
