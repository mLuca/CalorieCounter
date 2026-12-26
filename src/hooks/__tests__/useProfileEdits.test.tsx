import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { UnlockedSession } from '../../services/profileService';
import { SaveQueue, type ProfileEdit } from '../../services/saveQueue';
import { RevisionConflictError } from '../../services/storage/StorageAdapter';
import {
  DAY,
  favorite,
  food,
  meal,
  profileWith,
} from '../../services/__tests__/profileEditFixtures';
import type { UserProfileData } from '../../types/models';
import { useProfileEdits } from '../useProfileEdits';

const toSession = (profile: UserProfileData, version: number) =>
  ({ profile, key: 'key', envelopeMeta: { iv: String(version) } }) as unknown as UnlockedSession;

function setUp(profile = profileWith()) {
  let stored = profile;
  let version = 1;
  const saveQueue = new SaveQueue({
    save: async (session) => {
      if (session.envelopeMeta.iv !== String(version)) throw new RevisionConflictError();
      stored = session.profile;
      version += 1;
      return toSession(stored, version);
    },
    load: async () => toSession(stored, version),
  });
  saveQueue.open(toSession(stored, version));
  const { result } = renderHook(() => useProfileEdits(saveQueue));
  return {
    edits: () => result.current,
    stored: () => stored,
    /** Saves like another tab, so the next edit is repeated on this version */
    saveElsewhere: (edit: ProfileEdit) => {
      stored = edit(stored);
      version += 1;
    },
  };
}

const apple = food('p1', 'Apple');
const bread = food('p2', 'Bread');

describe('useProfileEdits', () => {
  it('keeps a typed meal name if the edit is repeated after the draft was cleared', async () => {
    const { edits, stored, saveElsewhere } = setUp();
    saveElsewhere((profile) => ({ ...profile, username: 'Changed elsewhere' }));

    await act(async () => {
      edits().setDraftMealName('m1', ' Snack ');
      const saving = edits().upsertPortion(DAY, 'm1', apple);
      edits().clearDraftMealName('m1');
      expect(await saving).toBe(true);
    });

    expect(stored().username).toBe('Changed elsewhere');
    expect(stored().logs[DAY].meals).toEqual([
      expect.objectContaining({ id: 'm1', name: 'Snack', isAutoNamed: false }),
    ]);
  });

  it('prefers the draft over the name given with the food', async () => {
    const { edits, stored } = setUp();
    await act(async () => {
      edits().setDraftMealName('m1', 'Draft');
      await edits().upsertPortion(DAY, 'm1', apple, 'Given');
      await edits().upsertPortion(DAY, 'm2', bread, 'Given');
    });
    expect(stored().logs[DAY].meals.map((m) => m.name)).toEqual(['Draft', 'Given']);
  });

  it('returns the favourite and meal exactly as stored, even after a repeated edit', async () => {
    const { edits, stored, saveElsewhere } = setUp(
      profileWith({ favoriteMeals: [favorite('f1', 'Breakfast', [apple])] }),
    );
    const touch: ProfileEdit = (profile) => ({ ...profile });

    await act(async () => {
      saveElsewhere(touch);
      const saved = await edits().saveFavoriteMeal(' Lunch ', [bread]);
      expect(saved).toEqual(stored().favoriteMeals?.[1]);
      expect(saved).toMatchObject({ name: 'Lunch' });
      expect(saved?.portions[0].id).not.toBe(bread.id);

      saveElsewhere(touch);
      const added = await edits().addFavoriteMealToDay(DAY, 'f1');
      expect(added).toEqual(stored().logs[DAY].meals[0]);
      expect(added).toMatchObject({ name: 'Breakfast', isUnmodifiedFavorite: true });
    });
  });

  it('stores nothing for an empty name or an unknown favourite', async () => {
    const { edits, stored } = setUp();
    const before = stored();
    await act(async () => {
      expect(await edits().saveFavoriteMeal('  ', [apple])).toBeNull();
      expect(await edits().addFavoriteMealToDay(DAY, 'unknown')).toBeNull();
    });
    expect(stored()).toBe(before);
  });

  it('keeps a new favourite as a draft until it is stored, but remembers its foods', async () => {
    const { edits, stored } = setUp();
    await act(async () => void (await edits().upsertFavoritePortion('new', apple)));
    await act(async () => void (await edits().upsertFavoritePortion('new', bread)));
    await act(async () => void (await edits().deleteFavoritePortion('new', 'p1')));

    expect(edits().favoriteDrafts).toEqual({ new: [bread] });
    expect(stored().favoriteMeals).toEqual([]);
    expect(stored().foodCache?.map((item) => item.name)).toEqual(['Apple', 'Bread']);

    await act(
      async () => void (await edits().upsertFavoriteMeal(favorite('new', 'Dinner', [bread]))),
    );
    expect(edits().favoriteDrafts).toEqual({});
    expect(stored().favoriteMeals?.map((f) => f.name)).toEqual(['Dinner']);
  });

  it('drops all drafts when the profile changes', async () => {
    const { edits, stored } = setUp(profileWith({ meals: [meal('m1', [])] }));
    await act(async () => {
      edits().setDraftMealName('m1', 'Draft');
      await edits().upsertFavoritePortion('new', apple);
    });
    act(() => edits().clearDrafts());

    expect(edits().getDraftMealName('m1')).toBeUndefined();
    expect(edits().favoriteDrafts).toEqual({});
    expect(stored().favoriteMeals).toEqual([]);
  });
});
