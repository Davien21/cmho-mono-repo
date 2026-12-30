import { EmployeeFormDialog } from "@/features/payroll/components/EmployeeFormDialog";
import ConfirmationDialog from "@/components/modals/ConfirmationDialog";
import FailedUploadsModal from "@/components/modals/FailedUploadsModal";
import { AddAdminModal } from "@/components/modals/AddAdminModal";
import { EditAdminModal } from "@/components/modals/EditAdminModal";
import { AddInventoryModal } from "@/components/modals/AddInventoryModal";
import { EditInventoryModal } from "@/components/modals/EditInventoryModal";
import { AddStockModal } from "@/components/modals/AddStockModal";
import { ReduceStockModal } from "@/components/modals/ReduceStockModal";
import { AIPreviewModal } from "@/components/modals/AIPreviewModal";

export const Modals = () => {
  return (
    <>
      <EmployeeFormDialog />
      <ConfirmationDialog />
      <FailedUploadsModal />
      <AddAdminModal />
      <EditAdminModal />
      <AddInventoryModal />
      <EditInventoryModal />
      <AddStockModal />
      <ReduceStockModal />
      <AIPreviewModal />
    </>
  );
};
