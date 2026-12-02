import { useContext } from 'react';
import { StudentDBContext } from '../context/contexts';

export function useStudentDB() {
  const ctx = useContext(StudentDBContext);
  if (!ctx) throw new Error('useStudentDB must be used within StudentDBProvider');
  return ctx;
}
