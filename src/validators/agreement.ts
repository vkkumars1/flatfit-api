import { z } from 'zod';

const ruleText = z.string().max(200).optional();

// why: the app sends the agreed house rules as a list of names (["Guests", "Quiet hours"]);
// the older object form (rule -> note) is still accepted for API clients that use it.
export const agreementRulesSchema = z.object({
  rules: z.union([
    z.array(z.string().trim().min(1).max(60)).max(20),
    z.object({
      guests: ruleText, quietHours: ruleText, dishes: ruleText, bills: ruleText,
      cleaning: ruleText, smoking: ruleText, pets: ruleText,
    }).passthrough(),
  ]),
});
