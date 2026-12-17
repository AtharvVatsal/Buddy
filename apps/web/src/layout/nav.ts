import {
  Activity,
  Brain,
  GitCompareArrows,
  History,
  LayoutDashboard,
  Network,
  PlugZap,
  Settings,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

/** Order follows the spec's module list (§4); Settings sits apart at the bottom. */
export const PROJECT_NAV: NavItem[] = [
  { to: "/overview", label: "Overview", icon: LayoutDashboard },
  { to: "/sessions", label: "Sessions", icon: Activity },
  { to: "/memory", label: "Memory", icon: Brain },
  { to: "/codebase", label: "Codebase", icon: Network },
  { to: "/changes", label: "Changes", icon: GitCompareArrows },
  { to: "/history", label: "History", icon: History },
];

export const SYSTEM_NAV: NavItem[] = [
  { to: "/integrations", label: "Integrations", icon: PlugZap },
  { to: "/settings", label: "Settings", icon: Settings },
];
