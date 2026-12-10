import type { UserRole } from './enums';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterRequestDto {
  email: string;
  password: string;
  fullName: string;
}

export interface LoginRequestDto {
  email: string;
  password: string;
}

export interface UpdateProfileRequestDto {
  fullName?: string;
  currentPassword?: string;
  newPassword?: string;
}

export interface AuthSessionDto {
  user: UserProfile;
  accessToken: string;
  expiresIn: string;
}

export interface RefreshTokenResponseDto {
  accessToken: string;
  expiresIn: string;
}
