// The two experiment arms. The `pr_model` flag's value is one of these keys:
// the flag's default value is "opus" (control) and its one variation is "haiku".
export const ARMS = {
  opus: "claude-opus-5-5",
  haiku: "claude-haiku-5-5",
} as const;

export type Arm = keyof typeof ARMS;

export const CONTROL_ARM: Arm = "opus";

// Anything unexpected falls back to control, so a misconfigured flag never picks a random model.
export function armFromFlagValue(value: unknown): Arm {
  return value === "haiku" ? "haiku" : CONTROL_ARM;
}
