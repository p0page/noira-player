import { RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { requestBridge } from '../bridge';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import type { AudioDelayDefaults } from '../generated/bridge.generated';
import { bilingual, t } from '../i18n';
import { createFocusRestoreRequest } from '../navigation/focusRequests';

const settingsScope = 'settings-panel';
const lanes = [['settings:close'], ['settings:sdr'], ['settings:hdr'],
  ['settings:reset', 'settings:cancel', 'settings:save']].map(keys => ({
  id: keys[0],
  cells: keys.map((key, center) => ({key, center})),
  fromAbove: keys.at(-1),
}));
const keys = lanes.flatMap(row => row.cells.map(cell => cell.key));
const limit = 250;
const step = 5;
type Mode = keyof AudioDelayDefaults;

function delayLabel(value: number) {
  if (value === 0) return '0 ms';
  const n = Math.abs(value) + ' ms';
  return value > 0 ? bilingual('声音延后 ' + n, 'Audio later by ' + n) : bilingual('声音提前 ' + n, 'Audio earlier by ' + n);
}

function DelaySlider({ mode, value, change, focusSave }: {
  mode: Mode;
  value: number;
  change: (update: (value: number) => number) => void;
  focusSave: () => void;
}) {
  const track = useRef<HTMLSpanElement>(null);
  const label = mode === 'hdrMs' ? 'HDR' : 'SDR';
  const position = 50 + value * 50 / limit;
  function drag(event: PointerEvent<HTMLButtonElement>) {
    const box = track.current?.getBoundingClientRect();
    if (!box?.width) return;
    const fraction = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
    const next = step * Math.round((fraction * 2 - 1) * limit / step);
    change(() => next);
  }
  return <Focusable focusKey={mode === 'hdrMs' ? 'settings:hdr' : 'settings:sdr'}
    className="settings-delay" aria-label={label}
    aria-valuemin={-limit} aria-valuemax={limit} aria-valuenow={value} aria-valuetext={delayLabel(value)}
    onSelect={focusSave} onAdjust={direction => change(current => Math.max(-limit, Math.min(limit, current + direction * step)))}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || !track.current) return;
      const bounds = track.current.getBoundingClientRect();
      if (Math.abs(event.clientY - (bounds.top + bounds.height / 2)) > 24) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag(event);
    }}
    onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) drag(event); }}>
    <span className="settings-delay__label"><strong>{label}</strong>{delayLabel(value)}</span>
    <span ref={track} className="settings-delay__track"><span style={{ left: position + '%' }} /></span>
    <span className="settings-delay__scale">
      <span>{bilingual('声音提前', 'Audio earlier')}</span><span>0</span><span>{bilingual('声音延后', 'Audio later')}</span>
    </span>
  </Focusable>;
}

export function SettingsPanel({ close, saving }: { close: () => void; saving: { current: boolean } }) {
  const [draft, setDraft] = useState<AudioDelayDefaults>();
  const [error, setError] = useState('');
  const [request, setRequest] = useState(() => createFocusRestoreRequest({scopeKey: settingsScope, focusKey: 'settings:sdr'}));
  const alive = useRef(false);
  const title = bilingual('设置', 'Settings');
  function cancel() {
    if (!saving.current) close();
  }

  useEffect(() => {
    alive.current = true;
    let current = true;
    requestBridge('settings.getAudioDelay', {}).then(value => {
      if (current) setDraft(value);
    }).catch(() => {
      if (current) setError(bilingual('无法读取设置，请重新打开。', 'Couldn’t read settings. Reopen to try again.'));
    });
    return () => { current = alive.current = false; };
  }, []);

  async function save() {
    if (!draft || saving.current) return;
    saving.current = true;
    try {
      await requestBridge('settings.setAudioDelay', draft);
      if (alive.current) close();
    } catch {
      if (alive.current) setError(bilingual('无法保存，请重试。', 'Couldn’t save. Try again.'));
    } finally { saving.current = false; }
  }

  return <div className="account-panel">
    <div className="details-dimmer" onClick={e => { if (e.target === e.currentTarget) cancel(); }}>
      <aside className="details-panel settings-panel" role="dialog" aria-modal="true" aria-label={title}>
        <FocusScope scopeKey={settingsScope} orderedKeys={keys} lanes={lanes} defaultFocusKey="settings:close"
          restoreFocusKey={draft && request.target.focusKey} restoreRequestId={draft && request.requestId}>
          <header>
            <h2>{title}</h2>
            <Focusable focusKey="settings:close" onSelect={cancel} aria-label={t('关闭')}><X /></Focusable>
          </header>
          <h3>{bilingual('音画同步', 'A/V sync')}</h3>
          <p>{bilingual('本机按输出模式使用对应的默认值。单独设置过的片源不受影响。',
            'Defaults follow the output mode on this device. Custom settings for individual versions stay unchanged.')}</p>
          {error && <p role="alert">{error}</p>}
          {!draft && !error && <p role="status">{bilingual('正在读取设置…', 'Loading settings…')}</p>}
          {draft && <>
            {(['sdrMs', 'hdrMs'] as const).map(mode =>
              <DelaySlider key={mode} mode={mode} value={draft[mode]}
                focusSave={() => setRequest(createFocusRestoreRequest({scopeKey: settingsScope, focusKey: 'settings:save'}))}
                change={update => {
                  if (!saving.current) setDraft(prev => prev && { ...prev, [mode]: update(prev[mode]) });
                }} />)}
            <div className="settings-actions">
              <Focusable focusKey="settings:reset" onSelect={() => {
                if (!saving.current) setDraft({ sdrMs: 0, hdrMs: 0 });
              }}><RotateCcw />{bilingual('全部归零', 'Reset both')}</Focusable>
              <Focusable focusKey="settings:cancel" onSelect={cancel}>{bilingual('取消', 'Cancel')}</Focusable>
              <Focusable focusKey="settings:save" onSelect={save}>{bilingual('保存', 'Save')}</Focusable>
            </div>
          </>}
        </FocusScope>
      </aside>
    </div>
  </div>;
}
