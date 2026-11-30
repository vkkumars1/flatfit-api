// Zod schema for the flat agreement (house rules) routes.

import { z } from 'zod';

// One optional note for a house rule, up to 200 characters.
const ruleText = z.string().max(200).optional();

/**
 * Body for saving a flat agreement.
 * The app sends the agreed house rules as a list of names, like ["Guests", "Quiet hours"].
 * The older object form (rule to note) is still accepted for API clients that use it.
 */
export const agreementRulesSchema = z.object({
  rules: z.union([
    z.array(z.string().trim().min(1).max(60)).max(20),
    z
      .object({
        guests: ruleText,
        quietHours: ruleText,
        dishes: ruleText,
        bills: ruleText,
        cleaning: ruleText,
        smoking: ruleText,
        pets: ruleText,
      })
      .passthrough(),
  ]),
});
