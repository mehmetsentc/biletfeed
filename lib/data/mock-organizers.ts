export interface MockOrganizer {
  id: string;
  slug: string;
  name: string;
  description: string;
  logo?: string;
  coverImage?: string;
  followerCount: number;
  eventCount: number;
  verified: boolean;
  /** Ham sosyal bağlantılar — gösterimden önce toPublicSocialLinks ile süzülür */
  socialLinks?: unknown;
}
