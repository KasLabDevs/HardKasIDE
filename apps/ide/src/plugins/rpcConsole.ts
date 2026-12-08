import { Terminal } from "lucide-react";
import { Plugin } from "@/engine/engine";
import { useIde } from "@/store/ide";
import { RpcConsoleView } from "@/views/RpcConsoleView";

/**
 * RPC console, Postman-style, for a custom Kaspa node: any method by name, with its params, the answer, history and
 * saved requests. It runs `hardkas rpc call`, which HardKas allows only for a verified custom build, so the rail shows
 * it only while a custom node is chosen.
 */
export class RpcConsolePlugin extends Plugin {
  view = RpcConsoleView;

  constructor() {
    super({
      name: "rpcConsole",
      displayName: "RPC console",
      description: "Call any method of a custom Kaspa node and see the answer",
      location: "mainPanel",
      icon: Terminal,
      order: 46,
      methods: ["open"],
      events: []
    });
  }

  open(): void {
    useIde.getState().openView(this.profile.name, "RPC console");
  }
}