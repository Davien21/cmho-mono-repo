import { CarePage } from "@/components/care/CarePage";
import { ManagerDashboard } from "@/features/care/home/ManagerDashboard";
import { MyDay } from "@/features/care/home/MyDay";
import { useCareUser } from "@/lib/care";

export default function CareHomePage() {
  return (
    <CarePage>
      <CareHome />
    </CarePage>
  );
}

function CareHome() {
  const { isManager } = useCareUser();
  return isManager ? <ManagerDashboard /> : <MyDay />;
}
