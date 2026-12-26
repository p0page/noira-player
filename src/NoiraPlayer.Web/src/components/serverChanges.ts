import { requestBridge } from '../bridge';

// A cancellation races the host commit. Its reply is a snapshot taken after
// the writer released its lock. Read back once if that reply is lost.
export async function cancelServerWrite(revision: string, requestId: string) {
  if (requestId) {
    try {
      return await requestBridge('servers.change', { action: 'cancel', revision, cancelRequestId: requestId });
    } catch { /* Read the committed directory below. */ }
  }
  return requestBridge('auth.bootstrap');
}
