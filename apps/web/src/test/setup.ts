import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { useSelection } from "@/store/selection";
import { useUi } from "@/store/ui";

beforeEach(() => {
  useSelection.setState({ selectedProjectId: null });
  useUi.setState({ addProjectOpen: false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
