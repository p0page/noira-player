import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, CirclePlus, RotateCcw } from 'lucide-react';
import { ArtworkImage } from '../components/ArtworkImage';
import type { BrowseShellLayer } from '../components/BrowseShell';
import type { EmbyWebClient } from '../emby';
import { bilingual } from '../i18n';
import type { Credit, MediaItem } from '../types';
import { DetailsPanel, type PanelEntry } from './DetailsPanel';

export type PeopleClient = Pick<EmbyWebClient, 'getPerson' | 'getPersonWorks'>;

interface Profile {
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
  initial?: CastReturn;
  close: () => void;
  onLayerChange?: (layer?: BrowseShellLayer) => void;
  onWork: (id: string, snapshot: CastReturn, signal: AbortSignal) => Promise<boolean>;
}

function role(credit: Credit) {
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
    {url ? <ArtworkImage portrait candidates={[url]} priority="deferred" /> : <b>{Array.from(name)[0]}</b>}
  </span>;
}

export function CastPanel({ item, client, initial, close, onWork, onLayerChange }: Props) {
  const credits = item.credits ?? [];
  const [index, setIndex] = useState(initial?.index ?? 0);
  const [person, setPerson] = useState<Credit | undefined>(initial && credits[initial.index]);
  const [profile, setProfile] = useState<Profile | undefined>(initial?.profile);
  const [workIndex, setWorkIndex] = useState(initial?.workIndex ?? 0);
  const [bio, setBio] = useState(false);
  const [start, setStart] = useState<number | null>(initial ? null : 0);
  const [revision, setRevision] = useState(0);
  const [failedWork, setFailedWork] = useState(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!person?.id || start == null) return;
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

  useLayoutEffect(() => () => pending.current?.abort(), []);
  function leavePerson() {
    pending.current?.abort();
    pending.current = null;
    setPerson(undefined);
    setFailedWork(false);
    setProfile(undefined);
    setStart(null);
    setWorkIndex(0);
  }

  useLayoutEffect(() => {
    if (!person) {
      onLayerChange?.({
        returnTarget: { scopeKey: 'details-actions', focusKey: 'details-action:cast' },
        onClose: close,
      });
      return () => onLayerChange?.(undefined);
    }
    onLayerChange?.({
      returnTarget: { scopeKey: 'details-panel', focusKey: `choice:${bio ? workIndex : index}` },
      onClose: bio ? () => setBio(false) : leavePerson,
    });
    return () => onLayerChange?.(undefined);
  }, [person, bio, workIndex, index, onLayerChange]);

  if (!person) {
    const entries = credits.map((credit, i) => ({
      title: credit.name, detail: role(credit), artwork: artwork(credit.name, credit.portrait),
      keepOpen: true,
      choose: () => { setIndex(i); setPerson(credit); setStart(credit.id ? 0 : null); },
    }));
    return <DetailsPanel key="people" title={bilingual('演职人员', 'Cast & crew')} gallery="cast"
      entries={entries} initialIndex={index} close={close} />;
  }

  const biography = profile?.biography;
  if (bio) return <DetailsPanel key="bio" title={person.name} entries={[]} close={() => setBio(false)}>
    <p className="credits-biography">{biography}</p>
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
  if (biography && biography.length > 150) {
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

  return <DetailsPanel key={'works-' + revision} gallery="works" title={person.name}
    entries={entries} initialIndex={workIndex} close={leavePerson}>
    <section className="credits-intro">
      {artwork(person.name, profile?.portrait ?? person.portrait)}
      <div>
        <strong>{role(person)}</strong>
        <p>{!person.id ? bilingual('媒体库未提供此人的标识。', 'No person ID in this library.')
          : !profile ? bilingual('正在加载影人资料…', 'Loading profile…')
          : biography ? biography.length > 150 ? biography.slice(0, 150) + '…' : biography
          : bilingual('暂无影人介绍', 'No biography available')}</p>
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
