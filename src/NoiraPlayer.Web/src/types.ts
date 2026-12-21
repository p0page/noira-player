export interface SessionBootstrap {
  serverUrl: string;
  userId: string;
  userName: string;
  nativeTransport?: boolean;
  accessToken?: string;
  authorization?: string;
}

export interface BootstrapResult {
  language?: import('./i18n').Locale;
  isXbox?: boolean;
  session: SessionBootstrap | null;
}

export interface LibraryView {
  id: string;
  name: string;
  collectionType: string;
  imageUrl?: string;
}

export interface MediaArtwork {
  seriesPoster?: string;
  seasonPoster?: string;
  primary?: string;
  thumb?: string;
  banner?: string;
  backdrop?: string;
}

export interface MediaTrack {
  index: number;
  kind: 'Audio' | 'Subtitle' | 'Video';
  title?: string;
  language?: string;
  codec?: string;
  channels?: number;
  width?: number;
  height?: number;
  external?: boolean;
  isDefault?: boolean;
  isForced?: boolean;
  isText?: boolean;
}

export interface MediaVersion {
  id: string;
  name?: string;
  container?: string;
  size?: number;
  bitrate?: number;
  runtimeTicks?: number;
  tracks: MediaTrack[];
  defaultAudio?: number;
  defaultSubtitle?: number;
}

export interface MediaItem {
  latestEpisodes?: import('./catalog/latestEpisodes').EpisodeUpdates;
  originalTitle?: string;
  genres?: string[];
  communityRating?: number;
  officialRating?: string;
  directors?: string[];
  cast?: string[];
  favorite?: boolean;
  played?: boolean;
  chapters?: { name?: string; ticks: number }[];
  versions?: MediaVersion[];
  unavailable?: boolean;
  audioStreamIndex?: number;
  subtitleStreamIndex?: number;
  id: string;
  name: string;
  type: string;
  productionYear?: number;
  seriesName?: string;
  seriesId?: string;
  seasonId?: string;
  indexNumber?: number;
  parentIndexNumber?: number;
  overview?: string;
  runtimeTicks?: number;
  startPositionTicks?: number;
  mediaSourceId?: string;
  artwork: MediaArtwork;
  // Temporary App.tsx compatibility; Task 8 consumes artwork directly.
  imageUrl?: string;
}

export interface ItemPage {
  items: MediaItem[];
  startIndex: number;
  totalRecordCount: number;
}

export interface LibraryItemsOptions {
  episodeIndex?: boolean;
  collectionType?: string;
  filters?: string;
  includeItemTypes?: string;
  searchTerm?: string;
}

export interface LatestItemsOptions {
  parentId?: string;
  includeItemTypes?: string;
  limit?: number;
}
