import { useRef, useState } from 'react';
import { currentLanguage, languages, switchLanguage, t, type Locale } from '../i18n';
import { DetailsPanel } from '../pages/DetailsPanel';

// Both entry points share the modal, save guard and selection semantics.
export function useLanguagePicker(onClose: () => void, onChanged = onClose) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const saving = useRef(false);
  const current = currentLanguage();
  function close() {
    if (saving.current) return;
    setOpen(false);
    setFailed(false);
    onClose();
  }
  async function select(code: Locale) {
    if (saving.current) return;
    if (code === current.code) return close();
    saving.current = true;
    setFailed(false);
    try {
      await switchLanguage(code);
    } catch {
      setFailed(true);
      return;
    } finally {
      saving.current = false;
    }
    setOpen(false);
    onChanged();
  }
  return {
    open, current, close, show: () => setOpen(true),
    panel: open && <div className="account-panel">
      <DetailsPanel title={t('语言')} close={close} entries={languages.map(({code, name}) => ({
        title: name, lang: code, selected: code === current.code,
        keepOpen: true, choose: () => void select(code),
      }))}>
        {failed && <p role="alert">{t('未能切换语言，请重试。')}</p>}
      </DetailsPanel>
    </div>,
  };
}
