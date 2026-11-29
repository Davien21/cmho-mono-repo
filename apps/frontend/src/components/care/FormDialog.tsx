import { ReactNode } from "react";
import { ResponsiveDialog } from "@/components/ResponsiveDialog";
import { Button, ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface FormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  // Leave out for a dialog that only shows information.
  onSubmit?: () => void;
  submitLabel?: string;
  submitVariant?: ButtonProps["variant"];
  submitDisabled?: boolean;
  isLoading?: boolean;
  size?: "md" | "lg" | "xl";
}

const SIZES = { md: "sm:max-w-lg", lg: "sm:max-w-2xl", xl: "sm:max-w-4xl" };

// The one dialog shell for home care forms: a desktop dialog, a phone drawer.
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  onSubmit,
  submitLabel = "Save",
  submitVariant,
  submitDisabled,
  isLoading,
  size = "md",
}: FormDialogProps) {
  return (
    <ResponsiveDialog.Root open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialog.Content
        className={cn("max-h-[92vh] gap-0 p-0", SIZES[size])}
      >
        <ResponsiveDialog.Header className="border-b px-5 py-4 text-left">
          <ResponsiveDialog.Title className="text-lg font-semibold">
            {title}
          </ResponsiveDialog.Title>
          {description && (
            <ResponsiveDialog.Description className="text-sm text-muted-foreground">
              {description}
            </ResponsiveDialog.Description>
          )}
        </ResponsiveDialog.Header>

        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit?.();
          }}
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {children}
          </div>

          <div className="flex justify-end gap-3 border-t px-5 py-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {onSubmit ? "Cancel" : "Close"}
            </Button>
            {onSubmit && (
              <Button
                type="submit"
                variant={submitVariant}
                isLoading={isLoading}
                disabled={submitDisabled}
              >
                {submitLabel}
              </Button>
            )}
          </div>
        </form>
      </ResponsiveDialog.Content>
    </ResponsiveDialog.Root>
  );
}
