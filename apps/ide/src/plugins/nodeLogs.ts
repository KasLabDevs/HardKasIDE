import { ScrollText } from "lucide-react";
import { Plugin } from "@/engine/engine";
import { useEnv } from "@/store/env";
import { NodeLogsView } from "@/views/NodeLogsView";

/**
 * The Local node's log, live, with filters by level and text (`docker logs` of HardKas' node container). It lives
 * inside each node (the node's details, Logs tab): opening it opens the Local node's details there. `view` stays for a
 * tab restored from an earlier session.
 */
export class NodeLogsPlugin extends Plugin {
  view = NodeLogsView;

  constructor() {
    super({
      name: "nodeLogs",
      displayName: "Node logs",
      description: "What the Local node prints, live, filtered by level and text",
      location: "mainPanel",
      icon: ScrollText,
      order: 45,
      methods: ["open"],
      events: []
    });
  }

  open(): void {
    const name = useEnv.getState().node?.containerName ?? "hardkas-kaspad-toccata-v2";
    void this.call("cluster", "openNodeLogs", name);
  }
}
