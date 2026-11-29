import * as React from "react";
import {
  LayoutDashboard,
  Users,
  ArrowRightLeft,
  Wallet,
  Package,
  History,
  Settings,
  Ruler,
  Tags,
  Truck,
  Image as ImageIcon,
  Shield,
  Activity,
  Bell,
  Scale,
  TrendingUp,
  HeartPulse,
  CalendarClock,
  IdCard,
  TriangleAlert,
  BarChart3,
  ClipboardList,
  ArrowLeftRight,
} from "lucide-react";
import { useNavigate, useLocation } from "react-router-dom";

import { NavMain } from "@/components/nav-main";
import { NavUser } from "@/components/nav-user";
import { AppSwitcher } from "@/components/app-switcher";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
} from "@/components/ui/sidebar";
import { useGetCurrentUserQuery, useLogoutMutation } from "@/store/auth-slice";
import { hasCareAccess, isCareManager, isCareOnly } from "@/lib/care";
import {
  useGetInventoryUnitsQuery,
  useGetInventoryCategoriesQuery,
  useGetSuppliersQuery,
} from "@/store/inventory-slice";
import { useGetMediaQuery, MediaCategory } from "@/store/media-slice";

// Centralized navigation configuration with breadcrumb support
export const navigationConfig = {
  apps: [
    {
      name: "Admin Manager",
      path: "/admin",
      icon: Wallet,
    },
    {
      name: "Inventory Manager",
      path: "/inventory",
      icon: Package,
    },
    {
      name: "Home Care",
      path: "/care",
      icon: HeartPulse,
    },
  ],
  careNav: [
    {
      title: "Dashboard",
      url: "/care",
      icon: LayoutDashboard,
      managerOnly: true,
      breadcrumbs: [{ label: "Home Care", url: "/care" }],
    },
    {
      title: "My day",
      url: "/care",
      icon: LayoutDashboard,
      staffOnly: true,
      breadcrumbs: [{ label: "Home Care", url: "/care" }],
    },
    {
      title: "Patients",
      url: "/care/patients",
      icon: Users,
      breadcrumbs: [
        { label: "Home Care", url: "/care" },
        { label: "Patients", url: "/care/patients" },
      ],
    },
    {
      title: "Visits",
      url: "/care/visits",
      icon: CalendarClock,
      breadcrumbs: [
        { label: "Home Care", url: "/care" },
        { label: "Visits", url: "/care/visits" },
      ],
    },
    {
      title: "Handovers",
      url: "/care/handovers",
      icon: ArrowLeftRight,
      breadcrumbs: [
        { label: "Home Care", url: "/care" },
        { label: "Shift handovers", url: "/care/handovers" },
      ],
    },
    {
      title: "Incidents",
      url: "/care/incidents",
      icon: TriangleAlert,
      breadcrumbs: [
        { label: "Home Care", url: "/care" },
        { label: "Incidents", url: "/care/incidents" },
      ],
    },
    {
      title: "Staff",
      url: "/care/staff",
      icon: IdCard,
      managerOnly: true,
      breadcrumbs: [
        { label: "Home Care", url: "/care" },
        { label: "Staff", url: "/care/staff" },
      ],
    },
    {
      title: "Alerts",
      url: "/care/alerts",
      icon: Bell,
      managerOnly: true,
      breadcrumbs: [
        { label: "Home Care", url: "/care" },
        { label: "Alerts", url: "/care/alerts" },
      ],
    },
    {
      title: "Reports",
      url: "/care/reports",
      icon: BarChart3,
      managerOnly: true,
      breadcrumbs: [
        { label: "Home Care", url: "/care" },
        { label: "Reports", url: "/care/reports" },
      ],
    },
    {
      title: "Activity log",
      url: "/care/activity",
      icon: ClipboardList,
      managerOnly: true,
      breadcrumbs: [
        { label: "Home Care", url: "/care" },
        { label: "Activity log", url: "/care/activity" },
      ],
    },
  ],
  salaryNav: [
    {
      title: "Salaries",
      url: "/admin",
      icon: LayoutDashboard,
      breadcrumbs: [{ label: "Salaries", url: "/admin" }],
    },
    {
      title: "Employees",
      url: "/admin/employees",
      icon: Users,
      breadcrumbs: [{ label: "Employees", url: "/admin/employees" }],
    },
    {
      title: "Payments",
      url: "/admin/payments",
      icon: ArrowRightLeft,
      breadcrumbs: [{ label: "Payment History", url: "/admin/payments" }],
    },
    {
      title: "Admins",
      url: "/admin/admins",
      icon: Shield,
      breadcrumbs: [{ label: "Admins", url: "/admin/admins" }],
    },
    {
      title: "Activities",
      url: "/admin/activities",
      icon: Activity,
      breadcrumbs: [{ label: "Activities", url: "/admin/activities" }],
    },
  ],
  inventoryNav: [
    {
      title: "Home",
      url: "/inventory",
      icon: LayoutDashboard,
      breadcrumbs: [{ label: "Inventory", url: "/inventory" }],
    },
    {
      title: "Inventory",
      url: "/inventory/items",
      icon: Package,
      breadcrumbs: [
        { label: "Inventory", url: "/inventory" },
        { label: "Items", url: "/inventory/items" },
      ],
    },
    {
      title: "Stock",
      url: "/inventory/stock",
      icon: History,
      breadcrumbs: [
        { label: "Inventory", url: "/inventory" },
        { label: "Stock", url: "/inventory/stock" },
      ],
      submenu: [
        {
          title: "Balance Stock",
          url: "/inventory/stock/balance",
          icon: Scale,
        },
        {
          title: "Update Stock",
          url: "/inventory/stock/update",
          icon: TrendingUp,
        },
        {
          title: "View Activities",
          url: "/inventory/stock/activities",
          icon: Activity,
        },
      ],
    },
    {
      title: "Activities",
      url: "/inventory/activities",
      icon: Activity,
      breadcrumbs: [
        { label: "Inventory", url: "/inventory" },
        { label: "Activities", url: "/inventory/activities" },
      ],
    },
    {
      title: "Notifications",
      url: "/inventory/notifications",
      icon: Bell,
      breadcrumbs: [
        { label: "Inventory", url: "/inventory" },
        { label: "Notifications", url: "/inventory/notifications" },
      ],
    },
    {
      title: "Settings",
      url: "/inventory/settings",
      icon: Settings,
      breadcrumbs: [
        { label: "Inventory", url: "/inventory" },
        { label: "Settings", url: "/inventory/settings" },
      ],
      submenu: [
        {
          title: "Units",
          url: "/inventory/settings?section=Units",
          icon: Ruler,
        },
        {
          title: "Categories",
          url: "/inventory/settings?section=Categories",
          icon: Tags,
        },
        {
          title: "Suppliers",
          url: "/inventory/settings?section=Suppliers",
          icon: Truck,
        },
        {
          title: "Gallery",
          url: "/inventory/settings?section=Gallery",
          icon: ImageIcon,
        },
      ],
    },
  ],
  // Additional routes not in sidebar navigation
  additionalRoutes: [
    {
      pattern: /^\/admin\/payments\/[^/]+$/,
      breadcrumbs: [
        { label: "Payment History", url: "/admin/payments" },
        { label: "Transfer Details", url: null }, // null means current page, not clickable
      ],
    },
    {
      pattern: /^\/care\/patients\/[^/]+$/,
      breadcrumbs: [
        { label: "Home Care", url: "/care" },
        { label: "Patients", url: "/care/patients" },
        { label: "Patient record", url: null },
      ],
    },
  ],
};

// Keep data for internal use
const data = navigationConfig;

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const location = useLocation();
  const navigate = useNavigate();
  const [logout, { isLoading: isLoggingOut }] = useLogoutMutation();

  const isInventoryPath = location.pathname.startsWith("/inventory");
  const isCarePath = location.pathname.startsWith("/care");
  const { data: userResponse } = useGetCurrentUserQuery();
  const user = userResponse?.data;

  // Care staff only get Home Care; everyone else gets it only with a care role.
  const apps = data.apps.filter((app) =>
    app.path === "/care" ? hasCareAccess(user) : !isCareOnly(user)
  );
  const careNavItems = data.careNav.filter((item) =>
    isCareManager(user) ? !("staffOnly" in item) : !("managerOnly" in item)
  );

  // Fetch counts for inventory settings submenu items
  const { data: unitsSummary } = useGetInventoryUnitsQuery(undefined, {
    skip: !isInventoryPath,
  });
  const { data: categoriesSummary } = useGetInventoryCategoriesQuery(
    undefined,
    {
      skip: !isInventoryPath,
    }
  );
  const { data: suppliersSummary } = useGetSuppliersQuery(undefined, {
    skip: !isInventoryPath,
  });
  const { data: mediaData } = useGetMediaQuery(
    { page: 1, limit: 100, category: MediaCategory.INVENTORY },
    { skip: !isInventoryPath }
  );

  const unitsCount = unitsSummary?.data?.length ?? 0;
  const categoriesCount = categoriesSummary?.data?.length ?? 0;
  const suppliersCount = suppliersSummary?.data?.length ?? 0;
  const galleryCount = mediaData?.data?.meta?.total ?? 0;

  const currentApp =
    (isInventoryPath
      ? data.apps.find((app) => app.name === "Inventory Manager")
      : data.apps.find((app) => location.pathname.startsWith(app.path))) ||
    data.apps[0];

  // Determine which nav items to show based on current app
  // Add counts to inventory nav submenu items
  const navItems = isInventoryPath
    ? data.inventoryNav.map((item) => {
        if (item.submenu) {
          return {
            ...item,
            submenu: item.submenu.map((subItem) => {
              let count: number | undefined;
              if (subItem.title === "Units") {
                count = unitsCount;
              } else if (subItem.title === "Categories") {
                count = categoriesCount;
              } else if (subItem.title === "Suppliers") {
                count = suppliersCount;
              } else if (subItem.title === "Gallery") {
                count = galleryCount;
              }
              return { ...subItem, badge: count };
            }),
          };
        }
        return item;
      })
    : isCarePath
    ? careNavItems
    : data.salaryNav;

  const handleLogout = async () => {
    try {
      await logout().unwrap();
      navigate("/login");
    } catch (error) {
      console.error(error);
    }
  };

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <AppSwitcher apps={apps} currentApp={currentApp} />
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={navItems} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser onLogout={handleLogout} isLoggingOut={isLoggingOut} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
