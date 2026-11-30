// Zod schema for chat messages.

import { z } from 'zod';
/** Body for sending a chat message: 1 to 1000 characters. */
export const sendMessageSchema = z.object({ text: z.string().min(1).max(1000) });
