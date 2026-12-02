export type EraId = "starlight" | "romanova" | "sanctuary" | "editorial";

export type SocialPlatform = "instagram" | "x" | "weibo" | "youtube" | "bilibili";

export interface SocialAccount {
  handle: string;
  url: string;
}

export type SocialAccounts = Partial<Record<SocialPlatform, SocialAccount>>;

export interface IdolTheme {
  accentColor: string;
  accentSoft: string;
  eraId: EraId;
  eraName: string;
  badgeText: string;
}

export interface FavoriteTreat {
  id: string;
  label: string;
}

export interface IdolProfile {
  id: string;
  name: string;
  englishName: string;
  stageTitle: string;
  fandomName: string;
  mascotName: string;
  mascotAvatarUrl: string;
  aiPersonaId: string | null;
  birthday: string;
  nextEventLabel: string;
  nextEventDate: string;
  theme: IdolTheme;
  socialAccounts: SocialAccounts;
  supportSlogans: string[];
  favoriteTreat: FavoriteTreat;
  sortOrder: number;
  enabled: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export interface IdolProfileInput {
  id?: string;
  name: string;
  englishName?: string;
  stageTitle?: string;
  fandomName?: string;
  mascotName?: string;
  mascotAvatarUrl?: string;
  aiPersonaId?: string | null;
  birthday?: string;
  nextEventLabel?: string;
  nextEventDate?: string;
  theme: {
    accentColor: string;
    accentSoft?: string;
    eraId?: EraId;
    eraName?: string;
    badgeText?: string;
  };
  socialAccounts?: SocialAccounts;
  supportSlogans?: string[];
  favoriteTreat?: FavoriteTreat;
  sortOrder?: number;
  enabled?: boolean;
}

export interface EraDefinition {
  id: EraId;
  name: string;
  englishName: string;
  tagline: string;
  themeColor: string;
  swatch: string;
}

export interface MilestoneItem {
  id: string;
  idolId: string;
  title: string;
  subtitle: string;
  dateText: string;
  targetAt: number;
  isBirthday: boolean;
  isCustom?: boolean;
  accentColor: string;
}
