import { FlaskConical } from "lucide-react";
import { Plugin } from "@/engine/engine";
import { useIde } from "@/store/ide";
import { RustyKaspaView } from "@/views/RustyKaspaView";

/** `cargo test` / `cargo bench` on your own rusty-kaspa checkout, with the results listed. */
export class RustyKaspaPlugin extends Plugin {
  view = RustyKaspaView;

  constructor() {
    super({
      name: "rustyKaspa",
      displayName: "rusty-kaspa tests",
      description: "Run cargo test and cargo bench on your rusty-kaspa copy",
      location: "mainPanel",
      icon: FlaskConical,
      order: 47,
      methods: ["open"],
      events: []
    });
  }

  open(): void {
    useIde.getState().openView(this.profile.name, "rusty-kaspa tests");
  }
}
