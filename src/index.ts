import type {
  EngineManifest,
  EngineResult,
  Policy,
  PolicyLock,
} from "@clockwork-kitten/crux/types";

/** Explicit Crux inputs supplied by the caller for a single repository. */
export type CodeOptions = {
  effectivePolicy: Policy;
  lock: PolicyLock;
};

/** The bootstrap package cannot yet evaluate code; it never returns a passing result. */
export async function checkCode(options: CodeOptions): Promise<EngineResult> {
  void options;
  throw new Error("Crucible code checks are not implemented in this skeleton.");
}

/** The bootstrap package cannot yet modify code. */
export async function fixCode(options: CodeOptions): Promise<EngineResult> {
  void options;
  throw new Error("Crucible code fixes are not implemented in this skeleton.");
}

/** No implementation manifest is available until the engine is implemented. */
export function getManifest(): EngineManifest {
  throw new Error(
    "Crucible's engine manifest is not implemented in this skeleton.",
  );
}
