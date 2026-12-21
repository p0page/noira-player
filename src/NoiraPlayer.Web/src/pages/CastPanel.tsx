import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, CirclePlus, RotateCcw } from 'lucide-react';
import { ArtworkImage } from '../components/ArtworkImage';
import type { BrowseShellLayer } from '../components/BrowseShell';
import type { EmbyWebClient } from '../emby';
import type { PublicProfile } from '../publicPerson';
import { bilingual, currentLanguage } from '../i18n';
import type { Credit, MediaItem } from '../types';
import { DetailsPanel, type PanelEntry } from './DetailsPanel';

export type PeopleClient = Pick<EmbyWebClient, 'getPerson' | 'getPersonWorks'> & Partial<Pick<EmbyWebClient, 'publicPeople'>>;

interface Profile {
  providers?: Awaited<ReturnType<EmbyWebClient['getPerson']>>['providers'];
  extra?: PublicProfile;
  biography?: string;
  portrait?: string;
  works: MediaItem[];
  next?: number;
  failed?: boolean;
  retryAt?: number;
}

export interface CastReturn {
  index: number;
  profile: Profile;
  workIndex: number;
}

interface Props {
  item: MediaItem;
  client: PeopleClient;
  index: number;
  person: Credit;
  initial?: CastReturn;
  close: () => void;
  onLayerChange?: (layer?: BrowseShellLayer) => void;
  onPortrait: (id: string, url: string) => void;
  onWork: (id: string, snapshot: CastReturn, signal: AbortSignal) => Promise<boolean>;
}

export function creditRole(credit: Credit) {
  if (credit.role) return credit.role;
  switch (credit.kind) {
    case 'Actor': return bilingual('演员', 'Actor');
    case 'Director': return bilingual('导演', 'Director');
    case 'Writer': return bilingual('编剧', 'Writer');
    case 'Producer': return bilingual('制片人', 'Producer');
    case 'GuestStar': return bilingual('客串', 'Guest star');
    default: return credit.kind;
  }
}

function artwork(name: string, url?: string, poster = false) {
  return <span className={poster ? 'credits-poster' : 'credits-face'} aria-hidden="true">
    {(!poster || !url) && <b>{Array.from(name)[0]}</b>}
    {url && <ArtworkImage portrait={poster} candidates={[url]} priority="deferred" />}
  </span>;
}

export function CreditPortrait({ person }: { person: Credit }) {
  return artwork(person.name, person.portrait);
}

export function castKey(index: number) {
  return 'details-action:cast:' + index;
}

export function CastPanel({ item, index, person, client, initial, close, onWork, onLayerChange, onPortrait }: Props) {
  const [profile, setProfile] = useState<Profile | undefined>(initial?.profile);
  const [workIndex, setWorkIndex] = useState(initial?.workIndex ?? 0);
  const [bio, setBio] = useState(false);
  const [start, setStart] = useState<number | null>(initial || !person.id ? null : 0);
  const [revision, setRevision] = useState(0);
  const [failedWork, setFailedWork] = useState(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!person.id || start == null) return;
    let active = true;
    const id = person.id;
    void Promise.allSettled([start ? Promise.resolve(undefined) : client.getPerson(id),
      client.getPersonWorks(id, start)]).then(([info, result]) => {
      if (!active) return;
      const page = result.status === 'fulfilled' ? result.value : undefined;
      const end = page && page.startIndex + page.items.length;
      setProfile(previous => {
        const works = new Map((start ? previous?.works : [])?.map(work => [work.id, work]));
        for (const work of page?.items ?? []) {
          if (work.id && work.id !== item.id && work.id !== item.seriesId &&
              (work.type === 'Movie' || work.type === 'Series')) works.set(work.id, work);
        }
        return {
          ...previous, ...(info.status === 'fulfilled' && info.value),
          works: [...works.values()],
          next: page && end && end > start && end < page.totalRecordCount ? end : undefined,
          failed: result.status === 'rejected' || info.status === 'rejected',
          retryAt: result.status === 'rejected' ? start : undefined,
        };
      });
      setRevision(n => n + 1);
      setStart(null);
    });
    return () => { active = false; };
  }, [client, item.id, item.seriesId, person, start]);

  const { providers, biography: original, portrait, extra } = profile ?? {};
  useEffect(() => {
    if (!providers || extra) return;
    let active = true;
    void client.publicPeople?.get(providers, currentLanguage().code === 'zh-CN' ? 'zh' : 'en', !original, !portrait && !person.portrait)
      ?.then(result => {
        if (active && result) setProfile(previous => previous?.providers === providers
          ? { ...previous, extra: result } : previous);
      });
    return () => { active = false; };
  }, [client, providers, original, portrait, person.portrait, extra]);

  const face = portrait ?? person.portrait ?? extra?.portrait;
  useEffect(() => {
    if (person.id && !person.portrait && face) onPortrait(person.id, face);
  }, [face, person, onPortrait]);

  useLayoutEffect(() => () => pending.current?.abort(), []);

  useLayoutEffect(() => {
    onLayerChange?.(bio ? {
      returnTarget: { scopeKey: 'details-panel', focusKey: 'choice:' + workIndex },
      onClose: () => setBio(false),
    } : {
      returnTarget: { scopeKey: 'details-actions', focusKey: castKey(index) },
      onClose: close,
    });
    return () => onLayerChange?.(undefined);
  }, [bio, workIndex, index, onLayerChange]);

  const biography = original || extra?.biography;
  if (bio) return <DetailsPanel key="bio" title={person.name} entries={[]} close={() => setBio(false)}>
    <p className="credits-biography">{biography}</p>
    {extra && <p className="credits-biography credits-sources">{extra.sources.join('\n\n')}</p>}
  </DetailsPanel>;

  async function openWork(id: string, i: number) {
    if (!profile || pending.current || start != null) return;
    const controller = new AbortController();
    pending.current = controller;
    setFailedWork(false);
    const ok = await onWork(id, { index, profile, workIndex: i }, controller.signal);
    if (!controller.signal.aborted) {
      pending.current = null;
      setFailedWork(!ok);
    }
  }

  const entries: PanelEntry[] = [];
  if (original && original.length > 150) {
    entries.push({
      title: bilingual('完整介绍', 'Full biography'), artwork: <BookOpen />, keepOpen: true,
      choose: () => { setWorkIndex(0); setBio(true); },
    });
  }
  for (const work of profile?.works ?? []) {
    const i = entries.length;
    entries.push({
      title: work.name, detail: [work.type === 'Series' ? bilingual('剧集', 'Series') : bilingual('电影', 'Movie'),
        work.productionYear].filter(Boolean).join(' · '),
      artwork: artwork(work.name, work.artwork.primary || work.artwork.thumb, true),
      keepOpen: true, choose: () => void openWork(work.id, i),
    });
  }
  if (profile?.failed || profile?.next) {
    const i = entries.length;
    entries.push({
      title: start != null ? bilingual('加载中…', 'Loading…') : profile.failed
        ? bilingual('重试', 'Retry') : bilingual('更多作品', 'Load more'),
      artwork: profile.failed ? <RotateCcw /> : <CirclePlus />, keepOpen: true,
      choose: () => {
        if (pending.current || start != null) return;
        setWorkIndex(profile.failed ? 0 : i);
        setStart(profile.failed ? profile.retryAt ?? 0 : profile.next!);
      },
    });
  }

  // Append late public results so the focused work keeps its original index.
  if (extra && (!original || original.length <= 150)) {
    const i = entries.length;
    entries.push({
      title: bilingual('资料与来源', 'Profile & sources'), artwork: <BookOpen />, keepOpen: true,
      choose: () => { setWorkIndex(i); setBio(true); },
    });
  }

  return <DetailsPanel key={'works-' + revision} gallery="works" title={person.name}
    entries={entries} initialIndex={workIndex} close={close}>
    <section className="credits-intro">
      {artwork(person.name, face)}
      <div>
        <strong>{creditRole(person)}</strong>
        <p>{!person.id ? bilingual('媒体库未提供此人的标识。', 'No person ID in this library.')
          : !profile ? bilingual('正在加载影人资料…', 'Loading profile…')
          : biography ? biography.length > 150 ? biography.slice(0, 150) + '…' : biography
          : bilingual('暂无影人介绍', 'No biography available')}</p>
        {extra && <small>{bilingual('补充资料来自维基媒体', 'Additional information from Wikimedia')}</small>}
      </div>
    </section>
    {profile && <div className="credits-heading">
      <h3>{bilingual('其他作品', 'Other titles')}</h3>
      {profile.failed && <p role="alert">{bilingual('部分资料加载失败', 'Some information could not be loaded')}</p>}
      {failedWork && <p role="alert">{bilingual('无法打开此作品，请重试。', 'Could not open this title. Try again.')}</p>}
      {!profile.failed && !profile.works.length && !profile.next &&
        <p>{bilingual('媒体库中暂无其他作品', 'No other titles in this library')}</p>}
    </div>}
  </DetailsPanel>;
}
