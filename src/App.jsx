import React from 'react';
import { BrowserRouter } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { StudentDBProvider } from './context/StudentDBContext';
import { AppRoutes } from './routes/AppRoutes';
import { ColdStartBanner } from './components/common/ColdStartBanner';

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <StudentDBProvider>
            <ToastProvider>
              <AppRoutes />
              <ColdStartBanner />
            </ToastProvider>
          </StudentDBProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
