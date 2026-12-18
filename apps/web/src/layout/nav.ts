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

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** The project's screens, in two groups: where you work, and what Buddy works out. */
export const PROJECT_GROUPS: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { to: "/overview", label: "Overview", icon: LayoutDashboard },
      { to: "/sessions", label: "Sessions", icon: Activity },
      { to: "/memory", label: "Memory", icon: Brain },
    ],
  },
  {
    label: "Intelligence",
    items: [
      { to: "/codebase", label: "Codebase", icon: Network },
      { to: "/changes", label: "Changes", icon: GitCompareArrows },
      { to: "/history", label: "History", icon: History },
    ],
  },
];

/** The application's screens. */
export const APPLICATION_GROUP: NavGroup = {
  label: "Configuration",
  items: [
    { to: "/integrations", label: "Integrations", icon: PlugZap },
    { to: "/settings", label: "Settings", icon: Settings },
  ],
};
