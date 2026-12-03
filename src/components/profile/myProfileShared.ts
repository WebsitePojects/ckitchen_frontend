// Mirrors GET/PATCH /me/profile and GET /me/activity (backend src/modules/me/routes.ts).
export interface MyProfileData {
  id: string
  name: string
  email: string
  role: string
  status: string
  createdAt: string
  lastLoginAt: string | null
  outlets: { id: string; code: string; name: string }[]
  employee: { id: string; fullName: string; position: string | null; photoUrl: string | null } | null
}

export interface MyActivityRow {
  id: string
  createdAt: string
  action: string
  description: string | null
  entityType: string | null
  entityId: string | null
}

export const MY_PROFILE_KEY = ['me', 'profile'] as const
export const MY_ACTIVITY_KEY = ['me', 'activity'] as const
