import { z } from 'zod';

export const apiKeyIdParamsSchema = z.object({ id: z.uuid() });
