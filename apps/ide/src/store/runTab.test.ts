import { beforeEach, describe, expect, it } from "vitest";
import { useIde, VIEW_PREFIX } from "./ide";
import { openDeployRun, useRunTab } from "./runTab";

describe("openDeployRun", () => {
  beforeEach(() => {
    useIde.getState().resetLayout();
    useIde.setState({ openFiles: [], activeFile: null, activeSidePlugin: "files", sidebarOpen: true });
    useRunTab.getState().select("payments");
  });

  it("opens Deploy & Run as a tab of the editor area, where it is docked from the start, and leaves the left column alone", () => {
    openDeployRun();
    const s = useIde.getState();
    expect(s.activeFile).toBe(`${VIEW_PREFIX}deployRun`);
    expect(s.openFiles.map((f) => [f.path, f.kind, f.title])).toEqual([[`${VIEW_PREFIX}deployRun`, "view", "Deploy & Run"]]);
    expect(s.activeSidePlugin).toBe("files");
  });

  it("opens it in the left column once it was docked there, opening the side bar if it was closed", () => {
    useIde.getState().setDock("deployRun", "left");
    useIde.setState({ activeSidePlugin: "files", sidebarOpen: false });
    openDeployRun();
    const s = useIde.getState();
    expect(s.activeSidePlugin).toBe("deployRun");
    expect(s.sidebarOpen).toBe(true);
    expect(s.openFiles).toEqual([]);
  });

  it("shows it again when it was hidden in the right column", () => {
    useIde.getState().setDock("deployRun", "right");
    useIde.getState().setPanelHidden("deployRun", true);
    openDeployRun();
    expect(useIde.getState().hiddenPanels.deployRun).toBeUndefined();
    expect(useIde.getState().revealed).toBe("deployRun");
  });

  it("goes to the tab the caller means, also when the panel is already open on another one", () => {
    openDeployRun();
    expect(useRunTab.getState().tab).toBe("payments");
    openDeployRun("silver");
    expect(useRunTab.getState().tab).toBe("silver");
    // No tab named: the one that was showing stays.
    openDeployRun();
    expect(useRunTab.getState().tab).toBe("silver");
    expect(useIde.getState().openFiles).toHaveLength(1);
  });
});
