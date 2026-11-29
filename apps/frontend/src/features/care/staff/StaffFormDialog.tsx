import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { yupResolver } from "@hookform/resolvers/yup";
import * as yup from "yup";
import { toast } from "sonner";

import { Input } from "@/components/ui/input";
import { FormDialog } from "@/components/care/FormDialog";
import { SelectField } from "@/components/care/fields";
import { useAddStaffMutation, useUpdateStaffMutation } from "@/store/care-slice";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { CARE_ROLE_LABELS, careRoleOf, useCareUser } from "@/lib/care";
import { CareRole, IStaff, IStaffInput } from "@/types/care";

interface FormValues {
  name: string;
  email: string;
  phone: string;
  role: CareRole;
  password: string;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  licenceNumber: string;
  licenceExpiry: string;
}

const MIN_PASSWORD_LENGTH = 8;

const schemaFor = (isNew: boolean) =>
  yup.object({
    name: yup.string().trim().required("Name is required"),
    email: yup
      .string()
      .trim()
      .email("Enter a valid email address")
      .required("Email is required"),
    phone: yup
      .string()
      .trim()
      .min(7, "Enter a full phone number")
      .max(20, "This phone number is too long")
      .required("Phone number is required"),
    role: yup
      .mixed<CareRole>()
      .oneOf(Object.values(CareRole), "Choose a role")
      .required("Choose a role"),
    password: yup
      .string()
      .default("")
      .test(
        "password-length",
        `Use at least ${MIN_PASSWORD_LENGTH} characters`,
        (value) => (value ? value.length >= MIN_PASSWORD_LENGTH : !isNew)
      ),
    address: yup.string().trim().default(""),
    emergencyContactName: yup.string().trim().default(""),
    emergencyContactPhone: yup.string().trim().default(""),
    licenceNumber: yup.string().trim().default(""),
    licenceExpiry: yup.string().default(""),
  });

const addSchema = schemaFor(true);
const editSchema = schemaFor(false);

const valuesFrom = (staff?: IStaff): FormValues => ({
  name: staff?.name ?? "",
  email: staff?.email ?? "",
  phone: staff?.phone ?? "",
  role: careRoleOf(staff) ?? ("" as CareRole),
  password: "",
  address: staff?.staff?.address ?? "",
  emergencyContactName: staff?.staff?.emergencyContactName ?? "",
  emergencyContactPhone: staff?.staff?.emergencyContactPhone ?? "",
  licenceNumber: staff?.staff?.licenceNumber ?? "",
  licenceExpiry: staff?.staff?.licenceExpiry?.slice(0, 10) ?? "",
});

const bodyFrom = (values: FormValues): IStaffInput => ({
  ...values,
  password: values.password || undefined,
  licenceExpiry: values.licenceExpiry || null,
});

interface StaffFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Pass a staff member to edit their record; leave out to add a new one.
  staff?: IStaff;
}

export function StaffFormDialog({ open, onOpenChange, staff }: StaffFormDialogProps) {
  const { user, isAdmin } = useCareUser();
  const [addStaff, { isLoading: isAdding }] = useAddStaffMutation();
  const [updateStaff, { isLoading: isUpdating }] = useUpdateStaffMutation();
  const isSelf = !!staff && staff._id === user?._id;

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: yupResolver(staff ? editSchema : addSchema),
    defaultValues: valuesFrom(staff),
  });

  useEffect(() => {
    if (open) reset(valuesFrom(staff));
  }, [open, staff, reset]);

  const roles = Object.values(CareRole).filter(
    (role) => isAdmin || role !== CareRole.CARE_ADMIN
  );

  const save = async (values: FormValues) => {
    try {
      if (staff) {
        const before = bodyFrom(valuesFrom(staff));
        const changed = Object.fromEntries(
          Object.entries(bodyFrom(values)).filter(
            ([key, value]) => value !== before[key as keyof IStaffInput]
          )
        ) as Partial<IStaffInput>;

        if (Object.keys(changed).length) {
          await updateStaff({ id: staff._id, ...changed }).unwrap();
          toast.success(
            changed.password
              ? `Staff record updated. ${staff.name} has been signed out everywhere.`
              : "Staff record updated"
          );
        }
      } else {
        await addStaff(bodyFrom(values)).unwrap();
        toast.success(`${values.name} has been added`);
      }

      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not save the staff record");
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={staff ? "Edit staff record" : "Add staff"}
      description={
        staff
          ? undefined
          : "They sign in with their email, this password and a code sent to them."
      }
      size="lg"
      submitLabel={staff ? "Save changes" : "Add staff"}
      isLoading={isAdding || isUpdating}
      onSubmit={handleSubmit(save)}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Full name" {...register("name")} formError={errors.name?.message} />
        <SelectField
          label="Role"
          value={watch("role")}
          onChange={(role) => setValue("role", role, { shouldValidate: true })}
          options={roles.map((role) => ({ value: role, label: CARE_ROLE_LABELS[role] }))}
          error={errors.role?.message}
          hint={isSelf ? "You cannot change your own role." : undefined}
          disabled={isSelf}
        />
        <Input
          type="email"
          label="Email"
          {...register("email")}
          formError={errors.email?.message}
        />
        <Input
          type="tel"
          label="Phone number"
          {...register("phone")}
          formError={errors.phone?.message}
        />
        <div className="sm:col-span-2">
          <Input
            autoComplete="off"
            label={staff ? "New password (leave empty to keep the current one)" : "First password"}
            {...register("password")}
            formError={errors.password?.message}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            At least {MIN_PASSWORD_LENGTH} characters.{" "}
            {staff
              ? "Changing it signs them out everywhere."
              : "Give it to them yourself; it is not sent to them."}
          </p>
        </div>
        <div className="sm:col-span-2">
          <Input label="Home address" {...register("address")} />
        </div>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-gray-900">Emergency contact</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Name" {...register("emergencyContactName")} />
          <Input type="tel" label="Phone number" {...register("emergencyContactPhone")} />
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-gray-900">Nursing licence</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Licence number" {...register("licenceNumber")} />
          <Input type="date" label="Expiry date" {...register("licenceExpiry")} />
        </div>
      </fieldset>
    </FormDialog>
  );
}
