import { z } from 'zod';

export const GlobalRoleSchema = z.enum(['GLOBAL_ADMIN', 'GLOBAL_EDITOR', 'GLOBAL_READER']);
export type GlobalRole = z.infer<typeof GlobalRoleSchema>;

export const DomainRoleSchema = z.enum(['DOMAIN_MANAGER', 'DOMAIN_VIEWER']);
export type DomainRole = z.infer<typeof DomainRoleSchema>;

export const TeamRoleSchema = z.enum(['TEAM_MANAGER', 'TEAM_EDITOR', 'TEAM_VIEWER']);
export type TeamRole = z.infer<typeof TeamRoleSchema>;

export const UserStatusSchema = z.enum(['ACTIVE', 'INVITED', 'DISABLED']);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const SupportedLocaleSchema = z.enum(['en', 'fr', 'es', 'de']);
export type SupportedLocale = z.infer<typeof SupportedLocaleSchema>;

export const ThemeModeSchema = z.enum(['light', 'dark', 'system']);
export type ThemeMode = z.infer<typeof ThemeModeSchema>;

export const DomainMembershipSchema = z.object({
  domainId: z.string().uuid(),
  domainName: z.string().optional(),
  role: DomainRoleSchema,
});
export type DomainMembership = z.infer<typeof DomainMembershipSchema>;

export const TeamMembershipSchema = z.object({
  teamId: z.string().uuid(),
  teamName: z.string().optional(),
  domainId: z.string().uuid(),
  domainName: z.string().optional(),
  role: TeamRoleSchema,
});
export type TeamMembership = z.infer<typeof TeamMembershipSchema>;

export const ImpersonatorInfoSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string(),
});
export type ImpersonatorInfo = z.infer<typeof ImpersonatorInfoSchema>;

export const AuthUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string(),
  status: UserStatusSchema,
  globalRole: GlobalRoleSchema.nullable(),
  isLocalAccount: z.boolean(),
  oidcBound: z.boolean(),
  locale: SupportedLocaleSchema,
  theme: ThemeModeSchema,
  domainMemberships: z.array(DomainMembershipSchema),
  teamMemberships: z.array(TeamMembershipSchema),
  impersonatedBy: ImpersonatorInfoSchema.nullable().optional(),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export interface AppScope {
  /** Direct domain IDs this business app is attached to */
  domainIds: string[];
  /** Team IDs this business app is attached to */
  teamIds: string[];
  /** Domain IDs of all teams this business app is attached to (for domain manager/viewer scope) */
  teamDomainIds: string[];
}
