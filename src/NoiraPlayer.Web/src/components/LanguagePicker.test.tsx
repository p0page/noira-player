// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FocusProvider } from '../focus/FocusProvider';
import { requestBridge } from '../bridge';
import { useLanguagePicker } from './LanguagePicker';

vi.mock('../bridge', async original => ({
  ...await original<typeof import('../bridge')>(), requestBridge: vi.fn(),
}));
vi.mock('../i18n', async original => {
  const actual = await original<typeof import('../i18n')>();
  return { ...actual, languages: [...actual.languages, { code: 'fr-FR', name: 'Français' }] };
});

afterEach(cleanup);

it('selects a third language by code, including when the confirm button repeats', async () => {
  const changed = vi.fn();
  function Fixture() {
    const picker = useLanguagePicker(vi.fn(), changed);
    return <><button onClick={picker.show}>Open</button>{picker.panel}</>;
  }
  render(<FocusProvider><Fixture /></FocusProvider>);
  fireEvent.click(screen.getByText('Open'));
  const third = screen.getByRole('button', { name:'Français', pressed:false });
  fireEvent.click(third);
  fireEvent.click(third);
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
  expect(requestBridge).toHaveBeenCalledTimes(1);
  expect(requestBridge).toHaveBeenCalledWith('settings.language', {language:'fr-FR'});
});
