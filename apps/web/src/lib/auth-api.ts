import type {
  AuthSessionDto,
  LoginRequestDto,
  RegisterRequestDto,
  UpdateProfileRequestDto,
  UserProfile,
} from '@eventx/shared-types';
import { z } from 'zod';
import { apiFetch, refreshAccessTokenSingleFlight, setAccessToken } from './api-client';

export const loginFormSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

export const registerFormSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(150, 'Full name is too long'),
  email: z.string().trim().email('Please enter a valid email address'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters')
    .regex(/[a-z]/, 'Password must include a lowercase letter')
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[0-9]/, 'Password must include a number'),
});

export const updateNameFormSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(150, 'Full name is too long'),
});

export const changePasswordFormSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: registerFormSchema.shape.password,
});

export type LoginFormValues = z.infer<typeof loginFormSchema>;
export type RegisterFormValues = z.infer<typeof registerFormSchema>;
export type UpdateNameFormValues = z.infer<typeof updateNameFormSchema>;
export type ChangePasswordFormValues = z.infer<typeof changePasswordFormSchema>;

export async function registerUser(input: RegisterRequestDto): Promise<AuthSessionDto> {
  const res = await apiFetch<AuthSessionDto>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
    skipAuthRefresh: true,
  });
  setAccessToken(res.data.accessToken);
  return res.data;
}

export async function loginUser(input: LoginRequestDto): Promise<AuthSessionDto> {
  const res = await apiFetch<AuthSessionDto>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
    skipAuthRefresh: true,
  });
  setAccessToken(res.data.accessToken);
  return res.data;
}

export async function logoutUser(): Promise<void> {
  try {
    await apiFetch<{ loggedOut: boolean }>('/auth/logout', {
      method: 'POST',
      skipAuthRefresh: true,
    });
  } finally {
    setAccessToken(null);
  }
}

export async function restoreSession(): Promise<UserProfile | null> {
  const token = await refreshAccessTokenSingleFlight();
  if (!token) {
    return null;
  }
  return fetchCurrentUser();
}

export async function fetchCurrentUser(): Promise<UserProfile> {
  const res = await apiFetch<UserProfile>('/users/me');
  return res.data;
}

export async function updateCurrentUser(input: UpdateProfileRequestDto): Promise<UserProfile> {
  const res = await apiFetch<UserProfile>('/users/me', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return res.data;
}
