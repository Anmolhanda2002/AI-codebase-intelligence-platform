import { z } from 'zod';

/** Mirrors the API password policy so users get immediate feedback. */
export const passwordRule = z
  .string()
  .min(10, 'At least 10 characters')
  .regex(/[a-z]/, 'Include a lowercase letter')
  .regex(/[A-Z]/, 'Include an uppercase letter')
  .regex(/[0-9]/, 'Include a number');
