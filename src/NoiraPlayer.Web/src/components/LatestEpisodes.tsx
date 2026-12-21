import { bilingual, t } from '../i18n';
import type { EpisodeUpdates } from '../catalog/latestEpisodes';

interface Props {
  id: string;
  updates?: EpisodeUpdates;
}

// The row owns one focus target. The A glyph is a hint, never a nested action.
export function LatestEpisodes({ id, updates }: Props) {
  const { seasons = [], count = 0 } = updates ?? {};
  const continuous = seasons.length === 1 && seasons[0].ranges.length === 1;
  return (
    <span className="latest-episodes" id={id}>
      {!!seasons.length && (
        <span className="latest-episodes__list" data-continuous={continuous}
          data-long-season={seasons.some(s => s.season >= 10)}
          data-specials={seasons.some(s => s.season === 0)}>
          {seasons.map(({ season, ranges }) => (
            <span key={season} className="latest-episodes__season">
              <b>{season === 0 ? t('特别篇') : bilingual(`第 ${season} 季`, `S${season}`)}</b>
              {ranges.map(({ start, end }, index) => (
                <span key={start} className="latest-episodes__range">
                  {index === 0 && bilingual('', 'E')}{start === end ? start : start + '–' + end}
                  {index === ranges.length - 1 ? bilingual(' 集', '') : bilingual('、', ', ')}
                </span>
              ))}
            </span>
          ))}
        </span>
      )}
      <span className="latest-episodes__footer">
        <span>{count ? bilingual(`新增 ${count} 集`, count === 1 ? '1 new episode' : `${count} new episodes`) : t('剧集')}</span>
        <span className="latest-episodes__action"><kbd aria-hidden="true">A</kbd>{t('选集')}</span>
      </span>
    </span>
  );
}
