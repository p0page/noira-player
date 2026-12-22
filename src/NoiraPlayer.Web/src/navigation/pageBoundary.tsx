import { createContext, useContext, type ReactNode } from 'react';

// Route identity and activity are independent. Parking a page must not
// invalidate consumers that only need a stable key for their memory.
const Active = createContext(true);
const Name = createContext<string | null>(null);

export function PageBoundary({ name, active, children }: {
  name: string; active: boolean; children: ReactNode;
}) {
  return <Name.Provider value={name}><Active.Provider value={active}>{children}</Active.Provider></Name.Provider>;
}

export const usePageActive = () => useContext(Active);

export function usePageKey(key: string) {
  const name = useContext(Name);
  return name === null ? key : JSON.stringify([name, key]);
}
