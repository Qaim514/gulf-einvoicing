import { createContext, use } from 'react';
import type { Session } from './types';

export const SessionContext = createContext<Session | null>(null);
export const useSession = (): Session => use(SessionContext)!;
export const useCanEdit = (): boolean => useSession().role !== 'viewer';
