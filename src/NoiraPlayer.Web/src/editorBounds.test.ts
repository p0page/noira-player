// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { requestBridge } from './bridge';
import { editWithHost } from './editorBounds';

vi.mock('./bridge', () => ({ requestBridge: vi.fn() }));

it.each(['serverUrl', 'port', 'username', 'password', 'search'])(
  'hands only the text area of %s to XAML and always restores it', async field => {
    const node = document.createElement('input');
    node.style.padding = '0 10px 0 30px';
    node.style.fontSize = '21px';
    node.getBoundingClientRect = () => new DOMRect(10, 20, 240, 54);
    const bridge = vi.mocked(requestBridge);
    for (const result of ['typed', null, new Error('failed')]) {
      bridge.mockImplementationOnce(async () => {
        if (result instanceof Error) throw result;
        return { value: result };
      });
      const task = editWithHost(node, field, '');
      expect(node.dataset.nativeEditing).toBe('true');
      expect(bridge).toHaveBeenLastCalledWith(field === 'search' ? 'search.editQuery' : 'auth.editField',
        expect.objectContaining({ x: Math.round(400000 / innerWidth), width: Math.round(2000000 / innerWidth),
          y: Math.round(200000 / innerHeight), height: Math.round(540000 / innerHeight),
          fontSize: Math.round(210000 / innerHeight) }),
        expect.anything());
      if (result instanceof Error) await expect(task).rejects.toThrow('failed');
      else await expect(task).resolves.toEqual({ value: result });
      expect(node.dataset.nativeEditing).toBeUndefined();
    }
  },
);
