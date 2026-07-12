import { z } from 'zod'

export const predictionSchema = z.object({
  user_id: z.uuid(),
  league_id: z.uuid(),
  fixture_id: z.number().int(),
  predicted_home: z.number().int().min(0).max(99),
  predicted_away: z.number().int().min(0).max(99),
  locked_at: z.string().nullable(),
})

export type Prediction = z.infer<typeof predictionSchema>
