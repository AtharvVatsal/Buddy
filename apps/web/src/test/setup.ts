import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { useLayout } from "@/store/layout";
import { useSelection } from "@/store/selection";
import { useUi } from "@/store/ui";

beforeEach(() => {
  sessionStorage.clear();
  useSelection.setState({ selectedProjectId: null });
  useUi.setState({ addProjectOpen: false });
  useLayout.setState({ timelineTimes: "clock" });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
