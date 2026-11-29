import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { useSignOutStaffMutation, useUpdateStaffMutation } from "@/store/care-slice";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { useCareUser } from "@/lib/care";
import { IStaff } from "@/types/care";

export type StaffConfirmAction = "signOut" | "turnOff" | "turnOn";

const devices = (count: number) => `${count} ${count === 1 ? "device" : "devices"}`;

interface StaffConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: StaffConfirmAction;
  staff: IStaff;
}

export function StaffConfirmDialog({
  open,
  onOpenChange,
  action,
  staff,
}: StaffConfirmDialogProps) {
  const { user } = useCareUser();
  const [signOutStaff, { isLoading: isSigningOut }] = useSignOutStaffMutation();
  const [updateStaff, { isLoading: isUpdating }] = useUpdateStaffMutation();

  const { name } = staff;
  const isSelf = staff._id === user?._id;

  const copy = {
    signOut: {
      title: "Sign out everywhere",
      text: `${name} will be signed out of ${devices(
        staff.activeSessions.length
      )} and must sign in again to use the portal. Use this for a lost phone, or when someone has left.${
        isSelf ? " This includes the device you are using now." : ""
      }`,
      submitLabel: "Sign out everywhere",
    },
    turnOff: {
      title: "Turn off account",
      text: `${name} will be signed out everywhere and will not be able to sign in until the account is turned on again. Everything they recorded stays in the portal.`,
      submitLabel: "Turn off account",
    },
    turnOn: {
      title: "Turn on account",
      text: `${name} will be able to sign in again.`,
      submitLabel: "Turn on account",
    },
  }[action];

  const confirm = async () => {
    try {
      if (action === "signOut") {
        const result = await signOutStaff(staff._id).unwrap();
        toast.success(`${name} has been signed out of ${devices(result.data.devices)}`);
      } else {
        await updateStaff({
          id: staff._id,
          status: action === "turnOff" ? "inactive" : "active",
        }).unwrap();
        toast.success(
          action === "turnOff"
            ? `${name}'s account has been turned off`
            : `${name}'s account has been turned on`
        );
      }

      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "That could not be done");
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title}
      submitLabel={copy.submitLabel}
      submitVariant={action === "turnOn" ? undefined : "destructive"}
      isLoading={isSigningOut || isUpdating}
      onSubmit={confirm}
    >
      <p className="text-sm text-gray-700">{copy.text}</p>
    </FormDialog>
  );
}
