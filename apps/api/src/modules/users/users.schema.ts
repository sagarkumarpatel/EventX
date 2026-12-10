import { z } from 'zod';

const passwordRule = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[a-z]/, 'Password must include a lowercase letter')
  .regex(/[A-Z]/, 'Password must include an uppercase letter')
  .regex(/[0-9]/, 'Password must include a number');

export const updateProfileSchema = z
  .object({
    fullName: z.string().trim().min(2).max(150).optional(),
    currentPassword: z.string().min(1).max(128).optional(),
    newPassword: passwordRule.optional(),
  })
  .refine(
    (data) =>
      data.fullName !== undefined ||
      (data.currentPassword !== undefined && data.newPassword !== undefined),
    {
      message: 'Provide fullName or both currentPassword and newPassword to update',
    },
  )
  .refine(
    (data) =>
      (data.currentPassword === undefined && data.newPassword === undefined) ||
      (data.currentPassword !== undefined && data.newPassword !== undefined),
    {
      message: 'Both currentPassword and newPassword are required to change password',
      path: ['newPassword'],
    },
  );

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
