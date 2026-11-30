import type { CoachTouchpoint } from "../../shared/domain";
import { COACH_PERSONA, TASK_EVENING, TASK_MONTHLY, TASK_MORNING, TASK_WEEKLY } from "./prompts";

/** system[0] is the shared persona, system[1] the touchpoint's task (§5.1). */
export const PERSONA_AND_TASK: Record<CoachTouchpoint, readonly [string, string]> = {
  morning: [COACH_PERSONA, TASK_MORNING],
  evening: [COACH_PERSONA, TASK_EVENING],
  weekly: [COACH_PERSONA, TASK_WEEKLY],
  monthly: [COACH_PERSONA, TASK_MONTHLY],
};
