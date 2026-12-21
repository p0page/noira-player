import { requestBridge } from './bridge';

// Share viewport fractions with the XAML host regardless of Xbox UI scaling.
export function editorBounds(input: HTMLInputElement) {
  const { left, top, width, height } = input.getBoundingClientRect();
  const style = getComputedStyle(input);
  const inset = parseFloat(style.paddingLeft) || 0;
  const right = parseFloat(style.paddingRight) || 0;
  const fontSize = parseFloat(style.fontSize);
  return {
    x: Math.round((left + inset) * 10000 / window.innerWidth),
    y: Math.round(top * 10000 / window.innerHeight),
    width: Math.round(Math.max(0, width - inset - right) * 10000 / window.innerWidth),
    height: Math.round(height * 10000 / window.innerHeight),
    fontSize: Number.isFinite(fontSize) ? Math.round(fontSize * 10000 / window.innerHeight) : 0,
    placeholder: input.placeholder,
  };
}

// Keep layout, focus and the field background in WebView. Only XAML draws the
// value, placeholder and caret until it has removed its editor.
export async function editWithHost(input: HTMLInputElement, field: string, value: string) {
  const bounds = editorBounds(input);
  input.dataset.nativeEditing = 'true';
  try {
    return await requestBridge<{ value: string | null }>(
      field === 'search' ? 'search.editQuery' : 'auth.editField',
      { ...(field === 'search' ? {} : { field }), value, ...bounds },
      { timeoutMs: 600_000 },
    );
  } finally {
    delete input.dataset.nativeEditing;
  }
}
