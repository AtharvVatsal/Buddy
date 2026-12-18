import { Navigate, Route, Routes } from "react-router-dom";
import { State } from "@/components/ui/state";
import { AppShell } from "@/layout/AppShell";
import { PageHeader } from "@/layout/PageHeader";
import { CodebasePage } from "@/pages/CodebasePage";
import { IntegrationsPage } from "@/pages/IntegrationsPage";
import { MemoryPage } from "@/pages/MemoryPage";
import { ChangesPage } from "@/pages/ChangesPage";
import { HistoryPage } from "@/pages/HistoryPage";
import { OverviewPage } from "@/pages/OverviewPage";
import { SessionsPage } from "@/pages/SessionsPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { Compass } from "lucide-react";

export function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/overview" replace />} />
        <Route path="overview" element={<OverviewPage />} />
        <Route path="sessions" element={<SessionsPage />} />
        <Route path="memory" element={<MemoryPage />} />
        <Route path="codebase" element={<CodebasePage />} />
        <Route path="changes" element={<ChangesPage />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="integrations" element={<IntegrationsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route
          path="*"
          element={
            <>
              <PageHeader title="Page not found" />
              <div className="px-6 py-14 lg:px-10">
                <State icon={Compass} title="There's nothing at this address">
                  Use the menu at the top to go back to your project.
                </State>
              </div>
            </>
          }
        />
      </Route>
    </Routes>
  );
}
