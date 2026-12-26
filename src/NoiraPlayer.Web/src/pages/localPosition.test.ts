import { expect, it } from 'vitest';
import { localPosition } from './DetailsPage';

it('offers only a distinct local position for the same visible item and source', () => {
  const item = { id: 'movie', name:'Movie', type:'Movie', artwork:{}, mediaSourceId:'cut' };
  const stop = { itemId: item.id, mediaSourceId:'cut', positionTicks:60e7, stoppedAt:1000, completed:false };
  expect(localPosition(item, stop)).toBe(60e7);
  expect(localPosition(item, stop, 'new')).toBeUndefined();
  expect(localPosition({...item, lastPlayedAt:1001}, stop)).toBeUndefined();
  expect(localPosition({...item, unavailable:true}, stop)).toBeUndefined();
  expect(localPosition({...item, startPositionTicks:60e7}, stop)).toBeUndefined();
  expect(localPosition(item, {...stop, completed:true})).toBeUndefined();
  expect(localPosition(item, {...stop, positionTicks:0})).toBeUndefined();
  expect(localPosition(item, {...stop, itemId:'another'})).toBeUndefined();
});
