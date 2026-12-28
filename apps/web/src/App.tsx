import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router';
import { api, ApiError } from './api';
import { AuditPage } from './pages/AuditPage';
import { CompanyPage } from './pages/CompanyPage';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { ImportPage } from './pages/ImportPage';
import { InvoiceFormPage } from './pages/InvoiceFormPage';
import { InvoicePage } from './pages/InvoicePage';
import { InvoicesPage } from './pages/InvoicesPage';
import { LoginPage } from './pages/LoginPage';
import { ProductsPage } from './pages/ProductsPage';
import { RegisterPage } from './pages/RegisterPage';
import { TestProviderPage } from './pages/TestProviderPage';
import { SessionContext } from './session';
import type { Session } from './types';

export function App() {
  const session = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<Session>('/auth/me'),
    staleTime: 60_000,
  });
  if (session.isPending) return null;
  if (!session.data) {
    if (session.error instanceof ApiError && session.error.status !== 401)
      return <p className="notice bad start-problem">{session.error.message}</p>;
    return (
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  return (
    <SessionContext value={session.data}>
      <TopBar session={session.data} />
      <main>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/invoices" element={<InvoicesPage />} />
          <Route path="/invoices/new" element={<InvoiceFormPage />} />
          <Route path="/invoices/import" element={<ImportPage />} />
          <Route path="/invoices/:id" element={<InvoicePage />} />
          <Route path="/invoices/:id/edit" element={<InvoiceFormPage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/company" element={<CompanyPage />} />
          <Route path="/audit" element={<AuditPage />} />
          <Route path="/test-provider" element={<TestProviderPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </SessionContext>
  );
}

const LINKS = [
  ['/', 'Today'],
  ['/invoices', 'Invoices'],
  ['/customers', 'Customers'],
  ['/products', 'Products'],
  ['/company', 'Company'],
  ['/audit', 'History'],
  ['/test-provider', 'Test provider'],
] as const;

function TopBar({ session }: { session: Session }) {
  const queries = useQueryClient();
  const navigate = useNavigate();
  const logOut = async () => {
    await api.post('/auth/logout');
    navigate('/');
    queries.clear();
  };
  return (
    <header className="top-bar">
      <span className="brand">
        Gulf e-invoicing <span className="country">{session.country === 'SA' ? 'Saudi Arabia' : 'UAE'}</span>
      </span>
      <nav aria-label="Main">
        {LINKS.map(([to, label]) => (
          <NavLink key={to} to={to} end={to === '/'}>
            {label}
          </NavLink>
        ))}
      </nav>
      <span className="who">{session.fullName}</span>
      <button className="on-ink" onClick={logOut}>
        Log out
      </button>
    </header>
  );
}
