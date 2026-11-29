import { api, type TreeNode } from "@/api/client";
import { Plugin } from "@/engine/engine";
import { languageForPath, useIde } from "@/store/ide";

/**
 * File manager service: the only plugin that touches the workspace file system.
 * Everyone else calls it (single owner of the file system).
 */
export class FileManagerPlugin extends Plugin {
  constructor() {
    super({
      name: "fileManager",
      displayName: "File manager",
      location: "none",
      methods: ["refresh", "readFile", "writeFile", "open", "saveFile", "saveCurrentFile", "getCurrentFile", "mkdir", "remove", "rename", "createFile"],
      events: ["currentFileChanged", "fileSaved", "treeChanged", "fileAdded", "fileRemoved"]
    });
  }

  onActivation(): void {
    // Load the workspace tree asynchronously so plugins activate and render immediately on first paint.
    // The Explorer stops its spinner on failure; the Console and the status bar say what went wrong.
    void this.refresh().catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      useIde.getState().log("error", `Could not read the project's files: ${msg}`);
      useIde.getState().setStatus(`Could not read the project's files: ${msg}`);
    });
  }

  async refresh(): Promise<void> {
    const state = useIde.getState();
    if (!state.workspace?.root) {
      state.setTree([]);
      return;
    }
    let tree: TreeNode[];
    try {
      ({ tree } = await api.fs.tree());
    } catch (e) {
      useIde.setState({ treeLoaded: true }); // stop the Explorer's "Reading the project…": the error is reported by the caller
      throw e;
    }
    state.setTree(tree);
    this.emit("treeChanged", tree);
  }

  readFile(path: string): Promise<string> {
    return api.fs.read(path);
  }

  async writeFile(path: string, content: string): Promise<void> {
    await api.fs.write(path, content);
    this.emit("fileSaved", path);
  }

  async open(path: string): Promise<void> {
    const state = useIde.getState();
    const already = state.openFiles.find((f) => f.path === path);
    if (already && already.content !== already.savedContent) {
      // Unsaved edits win: never replace a dirty buffer with what is on disk.
      state.setActiveFile(path);
    } else {
      // Not open, or open and clean: (re)load from disk so edits made outside the editor (agent, terminal) show up.
      const content = await api.fs.read(path);
      if (!already || content !== already.savedContent) {
        state.upsertOpenFile({ path, content, savedContent: content, language: languageForPath(path) });
      }
      state.setActiveFile(path);
    }
    this.emit("currentFileChanged", path);
  }

  getCurrentFile(): string | null {
    return useIde.getState().activeFile;
  }

  async saveFile(path: string): Promise<void> {
    const state = useIde.getState();
    const file = state.openFiles.find((f) => f.path === path);
    if (!file || file.kind === "view") return;
    await api.fs.write(path, file.content);
    state.markSaved(path);
    state.setStatus(`Saved ${path}`);
    this.emit("fileSaved", path);
  }

  async saveCurrentFile(): Promise<void> {
    const current = this.getCurrentFile();
    if (current && !current.startsWith("view:")) await this.saveFile(current);
  }

  async createFile(path: string, content = ""): Promise<void> {
    await api.fs.write(path, content);
    await this.refresh();
    this.emit("fileAdded", path);
    await this.open(path);
  }

  async mkdir(path: string): Promise<void> {
    await api.fs.mkdir(path);
    await this.refresh();
  }

  async remove(path: string): Promise<void> {
    await api.fs.remove(path);
    const state = useIde.getState();
    for (const f of state.openFiles) {
      if (f.path === path || f.path.startsWith(path + "/")) state.closeFile(f.path);
    }
    await this.refresh();
    this.emit("fileRemoved", path);
  }

  async rename(from: string, to: string): Promise<void> {
    await api.fs.rename(from, to);
    const state = useIde.getState();
    const prefix = from + "/";
    const affected = state.openFiles.filter((f) => f.path === from || f.path.startsWith(prefix));
    if (affected.length > 0) {
      const nextFiles = state.openFiles.map((f) => {
        if (f.path === from) return { ...f, path: to, language: languageForPath(to) };
        if (f.path.startsWith(prefix)) {
          const nextPath = to + "/" + f.path.slice(prefix.length);
          return { ...f, path: nextPath, language: languageForPath(nextPath) };
        }
        return f;
      });
      const activeFile =
        state.activeFile === from
          ? to
          : state.activeFile?.startsWith(prefix)
            ? to + "/" + state.activeFile.slice(prefix.length)
            : state.activeFile;
      useIde.setState({ openFiles: nextFiles, activeFile });
    }
    await this.refresh();
  }
}
